/**
 * The Repertoire on the server (spec 003): builds each Player's base trees
 * (`repertoire-build` job), keeps their Opening Drill rows in step with the
 * effective trees, stores the Player's edits and serves the Repertoire to
 * the device.
 *
 * A build reads the active Linked Account's Games with their Analysis, the
 * Repertoire evaluations and the fresh explorer answers of the positions it
 * reaches, and the Player's edits, and runs the pure builder per colour. A
 * colour whose inputs hash is unchanged keeps its tree, `seq` and Drills,
 * so an idle weekly rebuild changes no Drill (US4.2); only its `built_at`
 * moves, which ends the engine wake below. What the builder lacked (`needs`) is
 * queued: explorer answers on the `explorer` queue, engine evaluations as
 * `engine_job` kind `position`. Their arrival builds again: the explorer job
 * sends the build, and derive's sweep calls wakeRepertoireBuilds.
 */
import { createHash } from "node:crypto";
import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";

import { legalMoves, sideToMoveAt } from "#/domain/position-key";
import { puzzleRating } from "#/domain/puzzle-rating";
import { bandFor, buildBase } from "#/domain/repertoire-build";
import { effectiveTrees, openingDrills } from "#/domain/repertoire-edits";
import {
	type Band,
	type BaseTree,
	type BuildInput,
	EDIT_REFUSED,
	type ExplorerAnswer,
	type GameLine,
	type Need,
	type PlyEval,
	type PositionKey,
	REPERTOIRE_LAST_MOVE,
	type RepertoireData,
	type RepertoireEditEntry,
	type RepertoireEditPayload,
} from "#/domain/repertoire-types";
import { outcome } from "#/domain/result";
import type { Colour } from "#/domain/types";
import { queryKeys } from "#/lib/query-keys";
import type { RepertoireView } from "#/lib/views";
import {
	drill,
	game,
	linkedAccount,
	logEntry,
	playerGame,
	positionEval,
	repertoireBase,
	repertoireEval,
} from "#/server/db/schema.server";
import type { Db, Tx } from "#/server/db.server";
import { ratingGames } from "#/server/drills.server";
import { enqueuePositionEval } from "#/server/engine-queue.server";
import {
	cachedExplorerAnswers,
	explorerAvailable,
} from "#/server/explorer.server";
import type { JobDeps, JobPayloads, Send } from "#/server/jobs/queues.server";
import { realtime } from "#/server/realtime.server";

/**
 * Part of every inputs hash: raise it when buildBase changes what it makes
 * of the same inputs, so the next build writes the new trees.
 */
const BUILDER_VERSION = 1;
/** The plies a line can use: move 12 of both sides, and the position after. */
const LAST_PLY = 2 * REPERTOIRE_LAST_MOVE + 1;
/** Rounds of reading the evaluations and explorer answers a tree reaches. */
const MAX_PASSES = 8;
/** An edit's build waits this long, so a burst of edits builds once. */
const EDIT_BUILD_DELAY_MS = 10_000;

const COLOURS = ["white", "black"] as const satisfies readonly Colour[];

const uciMove = z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/, "not UCI");

/** RepertoireEditPayload, exactly: unknown keys are refused. */
export const repertoireEditPayloadSchema = z
	.strictObject({
		colour: z.enum(COLOURS),
		positionKey: z.string().min(20).max(100),
		op: z.enum(["replace", "add_reply", "remove_reply", "reset"]),
		uci: uciMove.optional(),
	})
	.refine((p) => p.op === "reset" || p.uci !== undefined, {
		message: "this op needs a move",
		path: ["uci"],
	}) satisfies z.ZodType<RepertoireEditPayload>;

/** An edit that cannot apply to its position; nothing is stored. */
export class RepertoireEditRefused extends Error {
	/** A refusal is an answer, not a fault: below 500, so it is not reported. */
	readonly status = 422;
	constructor(reason: string) {
		super(`${EDIT_REFUSED}: ${reason}`);
		this.name = "RepertoireEditRefused";
	}
}

/** The `repertoire-build` job: one Player, or a send per Player whose Backfill is done. */
export async function runRepertoireBuild(
	deps: JobDeps,
	data: JobPayloads["repertoire-build"],
): Promise<void> {
	if (data.playerId !== undefined) {
		if (
			data.reason === "sweep" &&
			(await hasRepertoire(deps.db, data.playerId))
		)
			return;
		await buildForPlayer(deps, data.playerId);
		return;
	}
	const players = await deps.db
		.select({ playerId: linkedAccount.playerId })
		.from(linkedAccount)
		.where(
			and(
				eq(linkedAccount.active, true),
				eq(linkedAccount.backfillState, "done"),
			),
		)
		.orderBy(asc(linkedAccount.playerId));
	for (const { playerId } of players)
		await deps.send("repertoire-build", { playerId, reason: data.reason });
}

/** Whether the Player has a built tree of either colour. */
async function hasRepertoire(db: Db | Tx, playerId: string): Promise<boolean> {
	const [row] = await db
		.select({ playerId: repertoireBase.playerId })
		.from(repertoireBase)
		.where(eq(repertoireBase.playerId, playerId))
		.limit(1);
	return row !== undefined;
}

/** The active Linked Account's username, or null. */
async function activeUsername(
	db: Db | Tx,
	playerId: string,
): Promise<string | null> {
	const [row] = await db
		.select({ username: linkedAccount.username })
		.from(linkedAccount)
		.where(
			and(eq(linkedAccount.playerId, playerId), eq(linkedAccount.active, true)),
		);
	return row?.username ?? null;
}

/**
 * The active account's Games as lines, oldest first, with their
 * position_eval rows up to LAST_PLY. The import keeps only standard-start
 * blitz and rapid Games, so every stored Game qualifies.
 */
async function gameInputs(db: Db | Tx, playerId: string, username: string) {
	const rows = await db
		.select({
			gameId: game.id,
			colour: playerGame.colour,
			moves: game.moves,
			whiteResult: game.whiteResult,
			blackResult: game.blackResult,
		})
		.from(playerGame)
		.innerJoin(game, eq(game.id, playerGame.gameId))
		.where(
			and(eq(playerGame.playerId, playerId), eq(playerGame.username, username)),
		)
		.orderBy(asc(game.endTime), asc(game.id));
	const lines: GameLine[] = rows.map((r) => ({
		gameId: r.gameId,
		colour: r.colour,
		uci: r.moves,
		result: outcome(r.colour === "white" ? r.whiteResult : r.blackResult),
	}));

	// Joined on player_game, not passed as ids: an account's Game count
	// has no bound, and Postgres takes at most 65,535 bind parameters.
	const evalRows = await db
		.select({
			gameId: positionEval.gameId,
			ply: positionEval.ply,
			cp: positionEval.cp,
			mate: positionEval.mate,
			best: positionEval.best,
		})
		.from(positionEval)
		.innerJoin(playerGame, eq(playerGame.gameId, positionEval.gameId))
		.where(
			and(
				eq(playerGame.playerId, playerId),
				eq(playerGame.username, username),
				lte(positionEval.ply, LAST_PLY),
			),
		)
		.orderBy(asc(positionEval.gameId), asc(positionEval.ply));
	const evals: Record<string, PlyEval[]> = {};
	for (const r of evalRows) {
		const list = evals[r.gameId] ?? [];
		evals[r.gameId] = list;
		while (list.length < r.ply) list.push({ cp: null, mate: null, best: null });
		list[r.ply] = { cp: r.cp, mate: r.mate, best: r.best };
	}
	return { lines, evals };
}

/** The Player's Repertoire edits, oldest first. */
async function editEntries(
	db: Db | Tx,
	playerId: string,
): Promise<RepertoireEditEntry[]> {
	const rows = await db
		.select({
			id: logEntry.id,
			madeAt: logEntry.madeAt,
			payload: logEntry.payload,
		})
		.from(logEntry)
		.where(
			and(
				eq(logEntry.playerId, playerId),
				eq(logEntry.kind, "repertoire_edit"),
			),
		)
		.orderBy(asc(logEntry.madeAt), asc(logEntry.id));
	return rows.map((r) => ({
		id: r.id,
		madeAt: r.madeAt.toISOString(),
		payload: r.payload as RepertoireEditPayload,
	}));
}

/** The explorer band of the Player's rating; null before they have a Game. */
async function playerBand(db: Db | Tx, playerId: string): Promise<Band | null> {
	const games = await ratingGames(db, playerId);
	return games.length === 0 ? null : bandFor(puzzleRating(games));
}

/** JSON with object keys sorted, so equal inputs give equal text. */
function canonical(value: unknown): string {
	return JSON.stringify(value, (_key, v: unknown) =>
		v !== null && typeof v === "object" && !Array.isArray(v)
			? Object.fromEntries(
					Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
						a < b ? -1 : a > b ? 1 : 0,
					),
				)
			: v,
	);
}

/** sha256 of everything buildBase reads, except the build time and seq. */
export function inputsHash(input: BuildInput): string {
	const { builtAt: _builtAt, seq: _seq, ...rest } = input;
	return createHash("sha256")
		.update(canonical({ v: BUILDER_VERSION, ...rest }))
		.digest("hex");
}

/**
 * Build one colour. The evaluations and explorer answers a build may read
 * are those of the positions it reaches, which depend on what it read, so
 * it reads the ones of every position in the tree and every need, and
 * builds again until a round reads nothing new. The final input then holds
 * the rows of every position in the tree, which wakeRepertoireBuilds relies
 * on: an evaluation that arrives for a position in the tree changes the
 * hash.
 */
async function buildColour(
	db: Db | Tx,
	base: Omit<BuildInput, "repertoireEvals" | "explorer">,
	now: Date,
): Promise<{
	input: BuildInput;
	tree: BaseTree;
	needs: Need[];
	stale: PositionKey[];
}> {
	const repertoireEvals: Record<PositionKey, PlyEval> = {};
	const explorer: Record<PositionKey, ExplorerAnswer> = {};
	const stale = new Set<PositionKey>();
	const asked = new Set<PositionKey>();
	for (let pass = 1; ; pass++) {
		const input: BuildInput = { ...base, repertoireEvals, explorer };
		const { tree, needs } = buildBase(input);
		const fresh = [
			...new Set([...Object.keys(tree.nodes), ...needs.map((n) => n.key)]),
		].filter((k) => !asked.has(k));
		if (fresh.length === 0 || pass === MAX_PASSES)
			return {
				input,
				tree,
				needs,
				stale: [...stale].filter((k) => k in tree.nodes).sort(),
			};
		for (const k of fresh) asked.add(k);
		const [evalRows, answers] = await Promise.all([
			db
				.select({
					positionKey: repertoireEval.positionKey,
					cp: repertoireEval.cp,
					mate: repertoireEval.mate,
					best: repertoireEval.best,
				})
				.from(repertoireEval)
				.where(inArray(repertoireEval.positionKey, fresh)),
			cachedExplorerAnswers(db, fresh, base.band, now),
		]);
		for (const r of evalRows)
			repertoireEvals[r.positionKey] = { cp: r.cp, mate: r.mate, best: r.best };
		// An answer older than 30 days, or one of another band after the
		// Player's rating moved, still builds the tree while the answer at
		// this band is queued, so its replies and their Drills do not
		// leave the Session in between (US4.2).
		for (const [k, c] of Object.entries(answers)) {
			explorer[k] = c.answer;
			if (!c.fresh) stale.add(k);
		}
	}
}

/** Serialises the writes to one Player's Repertoire rows. */
async function lockPlayer(tx: Db | Tx, playerId: string): Promise<void> {
	await tx.execute(
		sql`select pg_advisory_xact_lock(hashtext(${`repertoire:${playerId}`}))`,
	);
}

/** Build both colours' base trees of one Player and queue what the build lacked. */
export async function buildForPlayer(
	deps: JobDeps,
	playerId: string,
): Promise<{ changed: boolean; needs: Need[] }> {
	const { db } = deps;
	const now = deps.now();
	const username = await activeUsername(db, playerId);
	if (username === null) return { changed: false, needs: [] };

	const [{ lines, evals }, edits, band] = await Promise.all([
		gameInputs(db, playerId, username),
		editEntries(db, playerId),
		playerBand(db, playerId),
	]);
	// A token lichess refused counts as none, so the tree says so.
	const explorerOn = explorerAvailable();
	const built: Awaited<ReturnType<typeof buildColour>>[] = [];
	for (const colour of COLOURS) {
		const games = lines.filter((l) => l.colour === colour);
		// Only this colour's evaluations, so a Game of the other colour
		// leaves this colour's inputs hash, tree and Drills alone.
		const colourEvals: Record<string, PlyEval[]> = {};
		for (const g of games) {
			const list = evals[g.gameId];
			if (list) colourEvals[g.gameId] = list;
		}
		built.push(
			await buildColour(
				db,
				{
					colour,
					games,
					evals: colourEvals,
					explorerAvailable: explorerOn,
					edits: edits.filter((e) => e.payload.colour === colour),
					band: band ?? bandFor(puzzleRating([])),
					builtAt: now.toISOString(),
					seq: 0,
				},
				now,
			),
		);
	}
	const needs = built.flatMap((b) => b.needs);
	// built_at is `now`, taken before the reads, so an evaluation that
	// lands while the build reads still has a finished_at after it and
	// wakes the Player again. An unchanged colour still moves built_at to
	// `now`, so that wake builds once more and stops.

	const changed = await db.transaction(async (tx) => {
		await lockPlayer(tx, playerId);
		const stored = await tx
			.select({
				colour: repertoireBase.colour,
				hash: repertoireBase.inputsHash,
			})
			.from(repertoireBase)
			.where(eq(repertoireBase.playerId, playerId));
		let any = false;
		for (const { input, tree } of built) {
			const hash = inputsHash(input);
			if (stored.some((s) => s.colour === input.colour && s.hash === hash)) {
				await tx
					.update(repertoireBase)
					.set({
						builtAt: sql`greatest(${repertoireBase.builtAt}, ${now.toISOString()}::timestamptz)`,
					})
					.where(
						and(
							eq(repertoireBase.playerId, playerId),
							eq(repertoireBase.colour, input.colour),
						),
					);
				continue;
			}
			any = true;
			await tx
				.insert(repertoireBase)
				.values({
					playerId,
					colour: input.colour,
					tree,
					builtAt: now,
					inputsHash: hash,
				})
				.onConflictDoUpdate({
					target: [repertoireBase.playerId, repertoireBase.colour],
					set: {
						tree,
						builtAt: now,
						inputsHash: hash,
						seq: sql`nextval(pg_get_serial_sequence('repertoire_base', 'seq'))`,
					},
				});
		}
		for (const need of needs)
			if (need.kind === "eval")
				await enqueuePositionEval(tx, need.key, playerId);
		if (!any) return false;
		await syncOpeningDrills(tx, playerId, now);
		await realtime.publishInTx(tx, playerId, {
			type: "invalidate",
			keys: [queryKeys.repertoire, queryKeys.training],
			source: null,
		});
		return true;
	});

	// One attempt per position and band across all Players; the explorer
	// job sends this build again when its answer is stored.
	if (explorerOn) {
		const asks = [
			...needs.flatMap((n) => (n.kind === "explorer" ? [n] : [])),
			...built.flatMap((b) =>
				b.stale.map((key) => ({ key, band: b.input.band })),
			),
		];
		for (const { key, band: askBand } of asks)
			await deps.send(
				"explorer",
				{ positionKey: key, band: askBand, playerId },
				{ singletonKey: `explorer:${key}|${askBand}` },
			);
	}
	return { changed, needs };
}

/**
 * Add and retire the Player's Opening Drill rows to match the effective
 * trees (`opening-drill.per-move`, `opening-drill.new-move-new-drill`). A
 * Drill that leaves the trees is retired, so it leaves the Session while
 * its Answers stay; one that comes back is un-retired with its first
 * `addedAt`, so its schedule goes on from its Answers. Each change bumps
 * `seq` for the device mirror (004).
 */
export async function syncOpeningDrills(
	tx: Db | Tx,
	playerId: string,
	now: Date,
): Promise<{ added: number; retired: number }> {
	return tx.transaction(async (t) => {
		await lockPlayer(t, playerId);
		const listed = new Map<
			string,
			{ colour: Colour; positionKey: string; uci: string }
		>();
		for (const tree of effectiveTrees(await repertoireData(t, playerId)))
			for (const d of openingDrills(tree))
				listed.set(d.id, {
					colour: d.colour,
					positionKey: d.positionKey,
					uci: d.uci,
				});
		const rows = await t
			.select({ id: drill.id, retiredAt: drill.retiredAt })
			.from(drill)
			.where(and(eq(drill.playerId, playerId), eq(drill.kind, "opening")));
		const have = new Map(rows.map((r) => [r.id, r.retiredAt]));

		const fresh = [...listed].filter(([id]) => !have.has(id));
		const back = rows
			.filter((r) => r.retiredAt !== null && listed.has(r.id))
			.map((r) => r.id);
		const gone = rows
			.filter((r) => r.retiredAt === null && !listed.has(r.id))
			.map((r) => r.id);

		if (fresh.length > 0)
			await t
				.insert(drill)
				.values(
					fresh.map(([id, s]) => ({
						playerId,
						id,
						kind: "opening" as const,
						source: { kind: "opening" as const, ...s },
						area: null,
						phase: "opening" as const,
						addedAt: now,
					})),
				)
				.onConflictDoNothing({ target: [drill.playerId, drill.id] });
		const nextSeq = sql`nextval(pg_get_serial_sequence('drill', 'seq'))`;
		if (back.length > 0)
			await t
				.update(drill)
				.set({ retiredAt: null, seq: nextSeq })
				.where(and(eq(drill.playerId, playerId), inArray(drill.id, back)));
		if (gone.length > 0)
			await t
				.update(drill)
				.set({ retiredAt: now, seq: nextSeq })
				.where(and(eq(drill.playerId, playerId), inArray(drill.id, gone)));
		return { added: fresh.length + back.length, retired: gone.length };
	});
}

/**
 * Queue the build of every Player whose tree holds a position whose engine
 * `position` job finished since their last build. Returns how many builds
 * it queued. Positions are shared, so a job queued by one Player wakes
 * every Player whose tree reaches it. The build that wakes moves
 * `built_at` to its start, past the job, whether or not its tree changed,
 * so the wake fires once per evaluation.
 */
export async function wakeRepertoireBuilds(deps: JobDeps): Promise<number> {
	const rows = (await deps.db.execute(sql`
		select distinct rb.player_id
		from repertoire_base rb
		join engine_job j on j.kind = 'position' and j.status = 'done'
			and j.finished_at > rb.built_at
			and rb.tree -> 'nodes' ? j.target
		order by rb.player_id
	`)) as unknown as { player_id: string }[];
	for (const { player_id } of rows)
		await deps.send("repertoire-build", {
			playerId: player_id,
			reason: "needs",
		});
	return rows.length;
}

/**
 * Build every Player whose stored tree says the explorer is used while it
 * is off now, or the other way round. The jobs pod runs it at start: a
 * token seeded or removed takes effect with that restart, and its inputs
 * hash alone would wait for the weekly run. Returns the Players sent.
 */
export async function buildWhereExplorerChanged(
	deps: JobDeps,
	available = explorerAvailable(),
): Promise<number> {
	const was = available ? "unavailable" : "used";
	const rows = await deps.db
		.selectDistinct({ playerId: repertoireBase.playerId })
		.from(repertoireBase)
		.where(sql`${repertoireBase.tree} ->> 'explorer' = ${was}`)
		.orderBy(asc(repertoireBase.playerId));
	for (const { playerId } of rows)
		await deps.send("repertoire-build", { playerId, reason: "needs" });
	return rows.length;
}

/** Both colours' base trees and the Player's edits. */
export async function repertoireData(
	db: Db | Tx,
	playerId: string,
): Promise<RepertoireData> {
	const [rows, edits] = await Promise.all([
		db
			.select({
				tree: repertoireBase.tree,
				builtAt: repertoireBase.builtAt,
				seq: repertoireBase.seq,
			})
			.from(repertoireBase)
			.where(eq(repertoireBase.playerId, playerId))
			.orderBy(sql`${repertoireBase.colour} = 'black'`),
		editEntries(db, playerId),
	]);
	return {
		bases: rows.map((r) => ({
			...r.tree,
			builtAt: r.builtAt.toISOString(),
			seq: r.seq,
		})),
		edits,
	};
}

/** Why `payload` cannot apply at its position, or null when it can. */
function refusal(p: RepertoireEditPayload): string | null {
	let legal: boolean;
	try {
		// Every op, a reset too, must name a real position: the log keeps it.
		const moves = legalMoves(p.positionKey);
		legal = p.uci === undefined || moves.includes(p.uci);
	} catch {
		return "not a position";
	}
	const own = sideToMoveAt(p.positionKey) === p.colour;
	if (!legal) return `${p.uci} is not legal there`;
	if (p.op === "replace" && !own) return "the opponent moves there";
	if ((p.op === "add_reply" || p.op === "remove_reply") && own)
		return "the Player moves there";
	return null;
}

/**
 * Store one edit from the device (`edit.*`); a retried push stores nothing
 * new. The Opening Drills follow at once from the existing base trees, and
 * a build 10 s later fills the tree below the edit (`edit.replace-move`,
 * `edit.add-reply`).
 */
export async function appendRepertoireEdit(
	db: Db,
	send: Send,
	playerId: string,
	entry: RepertoireEditEntry & { deviceId: string },
): Promise<{ stored: boolean }> {
	const payload = repertoireEditPayloadSchema.parse(entry.payload);
	const reason = refusal(payload);
	if (reason !== null) throw new RepertoireEditRefused(reason);
	const madeAt = new Date(entry.madeAt);

	const stored = await db.transaction(async (tx) => {
		const inserted = await tx
			.insert(logEntry)
			.values({
				id: entry.id,
				playerId,
				kind: "repertoire_edit",
				madeAt,
				deviceId: entry.deviceId,
				payload,
			})
			.onConflictDoNothing({ target: logEntry.id })
			.returning({ id: logEntry.id });
		if (inserted.length === 0) return false;
		await syncOpeningDrills(tx, playerId, new Date());
		await realtime.publishInTx(tx, playerId, {
			type: "invalidate",
			keys: [queryKeys.repertoire, queryKeys.training],
			source: null,
		});
		return true;
	});
	if (stored)
		await send(
			"repertoire-build",
			{ playerId, reason: "edit" },
			{ startAfter: new Date(Date.now() + EDIT_BUILD_DELAY_MS) },
		);
	return { stored };
}

/** What the Repertoire page shows. */
export async function repertoireView(
	db: Db | Tx,
	playerId: string,
): Promise<RepertoireView> {
	const [data, account, band] = await Promise.all([
		repertoireData(db, playerId),
		db
			.select({ backfillState: linkedAccount.backfillState })
			.from(linkedAccount)
			.where(
				and(
					eq(linkedAccount.playerId, playerId),
					eq(linkedAccount.active, true),
				),
			),
		playerBand(db, playerId),
	]);
	return {
		data,
		backfillDone: account[0]?.backfillState === "done",
		band,
	};
}
