/**
 * The `derive` job (plan 001, Architecture flow steps 3 and 5): turns the
 * engine's raw evaluations into Mistakes with the domain module, queues the
 * `moves` job of each Mistake position, marks Mistakes ready once every
 * legal move is evaluated, reports failed Analyses, closes finished
 * Backfills (which starts their first Repertoire build), queues a build a
 * day later for each Player whose Backfill is done and who still has no
 * Repertoire, wakes the
 * Repertoire builds whose engine evaluations arrived and tells the Players'
 * open pages to refresh.
 *
 * It is woken by `NOTIFY engine_done` and swept every 30 s, so a lost
 * notification only delays it. Every step keys on state in the database
 * (`analysis.derived_at`, `mistake.ready`, `linked_account.backfill_state`)
 * and upserts by primary key, so running it twice changes nothing
 * (`queue.survives-restart`).
 */
import { getLogger } from "@viktorbarzin/log";
import { Chess } from "chess.js";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

import { findMistakes } from "#/domain/mistakes";
import type { Colour, Thresholds } from "#/domain/types";
import { queryKeys } from "#/lib/query-keys";
import { thresholds } from "#/server/app-settings.server";
import {
	analysis,
	engineJob,
	game,
	gameFlag,
	mistake,
	moveEval,
	playerGame,
	positionEval,
} from "#/server/db/schema.server";
import type { Db, Tx } from "#/server/db.server";
import { addMistakeDrills } from "#/server/drills.server";
import { enqueueMovesAnalysis } from "#/server/engine-queue.server";
import type { JobDeps } from "#/server/jobs/queues.server";
import { analysisLag } from "#/server/metrics.server";
import { realtime } from "#/server/realtime.server";
import { wakeRepertoireBuilds } from "#/server/repertoire.server";

const log = getLogger("chess-coach.derive");

/**
 * The views derive changes: Backfill progress, Weakness Areas, Mistakes,
 * Progress, and the Session's Drills, so new Mistake Drills join an open
 * Session without a reload (`firstrun.mistakes-join`).
 */
const INVALIDATE = [
	queryKeys.backfill,
	queryKeys.weakness,
	queryKeys.mistakes,
	queryKeys.progress,
	queryKeys.training,
];

export interface DeriveResult {
	/** Analysed Games turned into Mistakes in this run. */
	games: number;
	/** Mistakes that became ready for training in this run. */
	mistakesReady: number;
	/** Failed Analyses reported in this run. */
	failed: number;
}

export async function runDerive(deps: JobDeps): Promise<DeriveResult> {
	const { db } = deps;
	const t = await thresholds(db);

	let games = 0;
	const pending = await db
		.select({ gameId: analysis.gameId })
		.from(analysis)
		.where(sql`${analysis.state} = 'done' and ${analysis.derivedAt} is null`);
	for (const { gameId } of pending) {
		try {
			if (await deriveGame(deps, gameId, t)) games += 1;
		} catch (err) {
			// A Game the domain module cannot read is a bug to see in GlitchTip;
			// it stays underived, so it is derived once the bug is fixed.
			log.exception("derive failed for a Game", err, { game_id: gameId });
		}
	}

	const mistakesReady = await markReady(deps);
	const failed = await reportFailed(db);
	const closed = await closeBackfills(deps);
	await startRepertoires(deps, closed);
	// Engine `position` jobs done since a Player's last build wake that build.
	await wakeRepertoireBuilds(deps);
	return { games, mistakesReady, failed };
}

/** The Game's `game` job priority (0 new, 2 Backfill) and the Player it was queued for. */
async function gameJob(
	tx: Tx,
	gameId: string,
): Promise<{ priority: number; playerId: string | null } | null> {
	const [row] = await tx
		.select({ priority: engineJob.priority, playerId: engineJob.playerId })
		.from(engineJob)
		.where(and(eq(engineJob.kind, "game"), eq(engineJob.target, gameId)))
		.orderBy(asc(engineJob.priority))
		.limit(1);
	return row ?? null;
}

async function linkers(
	tx: Tx,
	gameId: string,
): Promise<{ playerId: string; colour: Colour }[]> {
	return tx
		.select({ playerId: playerGame.playerId, colour: playerGame.colour })
		.from(playerGame)
		.where(eq(playerGame.gameId, gameId))
		.orderBy(asc(playerGame.playerId));
}

async function publish(tx: Tx, playerIds: Iterable<string>): Promise<void> {
	for (const playerId of new Set(playerIds))
		await realtime.publishInTx(tx, playerId, {
			type: "invalidate",
			keys: INVALIDATE,
			source: null,
		});
}

/** Step (a): one Analysed Game to Mistakes, Game flags and `moves` jobs, in one transaction. */
async function deriveGame(
	deps: JobDeps,
	gameId: string,
	t: Thresholds,
): Promise<boolean> {
	let lagFrom: Date | null = null;
	const derived = await deps.db.transaction(async (tx) => {
		const [locked] = await tx
			.select({ gameId: analysis.gameId })
			.from(analysis)
			.where(
				sql`${analysis.gameId} = ${gameId} and ${analysis.state} = 'done' and ${analysis.derivedAt} is null`,
			)
			.for("update", { skipLocked: true });
		if (!locked) return false;

		const [g] = await tx.select().from(game).where(eq(game.id, gameId));
		if (!g) throw new Error(`game ${gameId} has an analysis but no row`);
		const evals = await tx
			.select({
				ply: positionEval.ply,
				cp: positionEval.cp,
				mate: positionEval.mate,
				best: positionEval.best,
				pv: positionEval.pv,
			})
			.from(positionEval)
			.where(eq(positionEval.gameId, gameId))
			.orderBy(asc(positionEval.ply));
		const links = await linkers(tx, gameId);
		const job = await gameJob(tx, gameId);
		const movesPriority = job?.priority === 0 ? 1 : 3;

		let unready = 0;
		for (const colour of new Set(links.map((l) => l.colour))) {
			const scan = findMistakes(g, evals, colour, t);
			const playerId =
				links.find((l) => l.playerId === job?.playerId && l.colour === colour)
					?.playerId ??
				(links.find((l) => l.colour === colour)?.playerId as string);
			for (const m of scan.mistakes) {
				const [row] = await tx
					.insert(mistake)
					.values({ gameId, ...m })
					.onConflictDoUpdate({
						target: [mistake.gameId, mistake.ply],
						set: {
							colour: m.colour,
							fen: m.fen,
							played: m.played,
							best: m.best,
							winBefore: m.winBefore,
							winAfter: m.winAfter,
							loss: m.loss,
							phase: m.phase,
							tags: m.tags,
							area: m.area,
							clockLeftCs: m.clockLeftCs,
							spentCs: m.spentCs,
						},
					})
					.returning({ ready: mistake.ready });
				if (row?.ready) continue;
				unready += 1;
				await enqueueMovesAnalysis(tx, {
					gameId,
					ply: m.ply,
					playerId,
					priority: movesPriority,
				});
			}
			await tx
				.insert(gameFlag)
				.values({ gameId, ...scan.flag })
				.onConflictDoUpdate({
					target: [gameFlag.gameId, gameFlag.colour],
					set: {
						peakWin: scan.flag.peakWin,
						missedWin: scan.flag.missedWin,
						result: scan.flag.result,
					},
				});
		}

		// A Player who linked a Game whose Mistakes were ready already gets
		// their Drills here, since markReady never sees those Mistakes again.
		await addMistakeDrills(tx, gameId, deps.now());
		await tx
			.update(analysis)
			.set({ derivedAt: deps.now() })
			.where(eq(analysis.gameId, gameId));
		await publish(
			tx,
			links.map((l) => l.playerId),
		);
		if (unready === 0 && job?.priority === 0) lagFrom = g.endTime;
		return true;
	});
	if (lagFrom) observeLag(deps, lagFrom);
	return derived;
}

function observeLag(deps: JobDeps, endTime: Date): void {
	analysisLag.observe(
		Math.max(0, (deps.now().getTime() - endTime.getTime()) / 1000),
	);
}

function legalMoves(fen: string): string[] {
	return new Chess(fen)
		.moves({ verbose: true })
		.map((m) => `${m.from}${m.to}${m.promotion ?? ""}`);
}

/**
 * Step (b): a Mistake is ready for training (`mistake.feeds-training`) once
 * every legal move of its position has a move_eval row, and becomes a
 * Mistake Drill of each Player who links its side (`drill.from-mistake`) in
 * the same transaction. Returns how many became ready.
 */
async function markReady(deps: JobDeps): Promise<number> {
	const candidates = await deps.db
		.selectDistinct({ gameId: mistake.gameId })
		.from(mistake)
		.innerJoin(
			moveEval,
			and(eq(moveEval.gameId, mistake.gameId), eq(moveEval.ply, mistake.ply)),
		)
		.where(eq(mistake.ready, false));

	let ready = 0;
	for (const { gameId } of candidates) {
		let lagFrom: Date | null = null;
		ready += await deps.db.transaction(async (tx) => {
			const open = await tx
				.select({ ply: mistake.ply, fen: mistake.fen })
				.from(mistake)
				.where(and(eq(mistake.gameId, gameId), eq(mistake.ready, false)))
				.for("update", { skipLocked: true });
			if (open.length === 0) return 0;
			const evaluated = await tx
				.select({ ply: moveEval.ply, uci: moveEval.uci })
				.from(moveEval)
				.where(
					and(
						eq(moveEval.gameId, gameId),
						inArray(
							moveEval.ply,
							open.map((m) => m.ply),
						),
					),
				);
			const done = open
				.filter((m) => {
					const have = new Set(
						evaluated.filter((e) => e.ply === m.ply).map((e) => e.uci),
					);
					return legalMoves(m.fen).every((uci) => have.has(uci));
				})
				.map((m) => m.ply);
			if (done.length === 0) return 0;

			await tx
				.update(mistake)
				.set({ ready: true })
				.where(and(eq(mistake.gameId, gameId), inArray(mistake.ply, done)));
			await addMistakeDrills(tx, gameId, deps.now());
			await publish(
				tx,
				(await linkers(tx, gameId)).map((l) => l.playerId),
			);
			if (done.length === open.length) {
				const job = await gameJob(tx, gameId);
				if (job?.priority === 0) {
					const [g] = await tx
						.select({ endTime: game.endTime })
						.from(game)
						.where(eq(game.id, gameId));
					lagFrom = g?.endTime ?? null;
				}
			}
			return done.length;
		});
		if (lagFrom) observeLag(deps, lagFrom);
	}
	return ready;
}

/**
 * Step (c): a failed Analysis (the worker gave up after two attempts) is
 * reported once as an ERROR, which reaches GlitchTip (`queue.gives-up`).
 * The report is written before the commit, so a crash repeats it rather
 * than losing it.
 */
async function reportFailed(db: Db): Promise<number> {
	return db.transaction(async (tx) => {
		const failed = await tx
			.update(analysis)
			.set({ derivedAt: sql`now()` })
			.where(
				sql`${analysis.state} = 'failed' and ${analysis.derivedAt} is null`,
			)
			.returning({ gameId: analysis.gameId });
		if (failed.length === 0) return 0;
		const gameIds = failed.map((f) => f.gameId);
		for (const gameId of gameIds)
			log.exception(
				"engine analysis failed twice; the Game is skipped",
				new Error(`analysis of game ${gameId} failed`),
				{ game_id: gameId },
			);
		const links = await tx
			.selectDistinct({ playerId: playerGame.playerId })
			.from(playerGame)
			.where(inArray(playerGame.gameId, gameIds));
		await publish(
			tx,
			links.map((l) => l.playerId),
		);
		return failed.length;
	});
}

/**
 * Step (d): a Backfill is done when the import has found all its Games
 * (`backfill_total` is set) and every one of them is analysed and derived,
 * or failed. Its end fills Progress's past weeks (`progress.area-history`)
 * through `focus-weekly`, and starts the first Repertoire build
 * (`repertoire.built-after-backfill`). The jobs are sent before the commit:
 * if the commit fails, the next run sends them again, and both are
 * idempotent.
 */
async function closeBackfills(deps: JobDeps): Promise<string[]> {
	return deps.db.transaction(async (tx) => {
		const closed = (await tx.execute(sql`
			update linked_account a set backfill_state = 'done'
			where a.backfill_state = 'running'
				and a.backfill_total is not null
				and (
					select count(*) from player_game pg
					join analysis an on an.game_id = pg.game_id
					where pg.player_id = a.player_id and pg.username = a.username
						and pg.source = 'backfill'
						and an.state in ('done', 'failed') and an.derived_at is not null
				) >= a.backfill_total
				and not exists (
					select 1 from player_game pg
					left join analysis an on an.game_id = pg.game_id
					where pg.player_id = a.player_id and pg.username = a.username
						and pg.source = 'backfill'
						and (an.derived_at is null or an.state not in ('done', 'failed'))
				)
			returning a.player_id
		`)) as unknown as { player_id: string }[];
		for (const { player_id } of closed) {
			await deps.send(
				"focus-weekly",
				{ playerId: player_id, backfillDone: true },
				{ singletonKey: `backfill:${player_id}` },
			);
			await deps.send("repertoire-build", {
				playerId: player_id,
				reason: "backfill",
			});
		}
		const ids = closed.map((c) => c.player_id);
		await publish(tx, ids);
		return ids;
	});
}

/** The sweep builds a Player with no Repertoire at most once per UTC day. */
const SWEEP_BUILD_SECONDS = 24 * 60 * 60;

/**
 * Step (e): every Player whose Backfill is done and who still has no
 * Repertoire gets a build that starts now (`repertoire.built-after-backfill`).
 * This covers a Backfill closed before spec 003 shipped, and a first build
 * whose retries all failed. The job is throttled by pg-boss
 * (`singletonSeconds`): its unique index on (name, singleton_on, key) keeps
 * one job per key in each UTC day, in any state but cancelled, so the
 * sweeps of that day add nothing once it is sent, and a build that keeps
 * failing runs about once a day, not every 30 s. It has its own key,
 * `repertoire-sweep-daily:<playerId>`, apart from the build key
 * `repertoire:<playerId>`: on the stately queue a waiting sweep job under
 * the build key would take in the Player's other builds (explorer answers,
 * engine wakes, edits) and then skip them as a sweep. It is also apart
 * from `repertoire-sweep:<playerId>`, the key of the day-delayed job the
 * previous sweep queued: that job holds its key's one `created` slot until
 * it starts, and builds nothing then, since the Player has a Repertoire.
 * A sweep that runs while the first build is still running queues this job
 * too; the two builds take the Player's lock in turn and the second
 * changes nothing. `closedNow` are the Players whose Backfill this run
 * closed: their immediate build is already queued.
 */
async function startRepertoires(
	deps: JobDeps,
	closedNow: string[],
): Promise<void> {
	const rows = (await deps.db.execute(sql`
		select distinct a.player_id from linked_account a
		where a.active and a.backfill_state = 'done'
			and not exists (
				select 1 from repertoire_base rb where rb.player_id = a.player_id
			)
		order by a.player_id
	`)) as unknown as { player_id: string }[];
	for (const { player_id } of rows) {
		if (closedNow.includes(player_id)) continue;
		await deps.send(
			"repertoire-build",
			{ playerId: player_id, reason: "sweep" },
			{
				singletonKey: `repertoire-sweep-daily:${player_id}`,
				singletonSeconds: SWEEP_BUILD_SECONDS,
			},
		);
	}
}
