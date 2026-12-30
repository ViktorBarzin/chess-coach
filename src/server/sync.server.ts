/**
 * The server half of the device mirror (spec 004, contracts/sync-api.md):
 * push merges the device's log entries by id, pull sends every synced row
 * and entry the device has not seen, and the puzzle reserve hands out unseen
 * puzzles per Weakness Area candidate.
 *
 * Pull pages by a transaction watermark, not by `seq` alone. A row's `seq`
 * is taken when its transaction writes it, but the row becomes visible only
 * at COMMIT, so a reader can see seq 12 while seq 11 is still uncommitted;
 * a cursor of "highest seq seen" would skip seq 11 for good. The cursor is
 * therefore the snapshot's xmin: every transaction below it had finished
 * when the pull read, so a row with `tx` below the cursor was already sent
 * (or rolled back). Rows at or above it may be sent twice; the device keeps
 * the newer seq, so a repeat is harmless.
 *
 * No table here holds a next date (`replay.no-stored-dates`): the device and
 * the server both replay it from the Answers.
 */
import {
	and,
	arrayOverlaps,
	asc,
	eq,
	gte,
	inArray,
	lte,
	notExists,
	notInArray,
	sql,
} from "drizzle-orm";
import { z } from "zod";

import { puzzleRating } from "#/domain/puzzle-rating";
import { CANDIDATE_THEMES } from "#/domain/puzzle-themes";
import type { RepertoireEditPayload } from "#/domain/repertoire-types";
import {
	type AnswerPayload,
	PUZZLE_RATING_BAND,
	type PuzzleInfo,
} from "#/domain/training-types";
import {
	type AppSettingWire,
	type Change,
	type DrillRow,
	type GameBundle,
	type LinkedAccountWire,
	LOG_ENTRY_VERSION,
	type LogEntry,
	logEntrySchema,
	type PullQuery,
	type PullResponse,
	type PuzzlesRequest,
	type PuzzlesResponse,
	type RepertoireBaseWire,
	type SettingPayload,
	type SyncTable,
	type WeaknessWeekWire,
} from "#/lib/sync-types";
import { AnswerRefused, appendAnswer } from "#/server/answers.server";
import {
	analysis,
	appSetting,
	drill,
	game,
	gameFlag,
	linkedAccount,
	logEntry,
	mistake,
	moveEval,
	player,
	playerGame,
	positionEval,
	pushSubscription,
	puzzle,
	repertoireBase,
	syncTombstone,
	weaknessWeek,
} from "#/server/db/schema.server";
import type { Db, Tx } from "#/server/db.server";
import {
	combinationViews,
	ratingGames,
	withCombination,
} from "#/server/drills.server";
import type { Send } from "#/server/jobs/queues.server";
import { getSend } from "#/server/jobs/send.server";
import { appendSetting, type SettingKey } from "#/server/log.server";
import {
	appendRepertoireEdit,
	RepertoireEditRefused,
} from "#/server/repertoire.server";

// Push

export type PushResult =
	| { kind: "ok"; stored: string[] }
	| { kind: "invalid"; invalid: { id: string; reason: string }[] }
	| { kind: "upgrade" };

/** Every key appendSetting accepts; the Record makes a new key a type error here. */
const SETTING_KEYS: Record<SettingKey, true> = {
	focus_override: true,
	"target_rating.blitz": true,
	"target_rating.rapid": true,
	time_zone: true,
	new_limit: true,
	reminder_time: true,
	game_notifications: true,
};

const settingPayloadSchema = z.strictObject({
	key: z.enum(Object.keys(SETTING_KEYS) as [SettingKey, ...SettingKey[]]),
	value: z.unknown(),
});

type ParsedEntry = z.infer<typeof logEntrySchema>;

/** A setting entry that cannot apply as the Player's data stands. */
class SettingRefused extends Error {}

/** Thrown inside the push transaction to roll the whole batch back. */
class BatchRefused extends Error {}

/** The id of a raw entry, for an `invalid` item; "" when it has none. */
function rawId(raw: unknown): string {
	if (typeof raw === "object" && raw !== null && "id" in raw) {
		const id = (raw as { id: unknown }).id;
		if (typeof id === "string") return id;
	}
	return "";
}

function rawVersion(raw: unknown): unknown {
	return typeof raw === "object" && raw !== null && "v" in raw
		? (raw as { v: unknown }).v
		: undefined;
}

/** What a refusal says, without echoing the payload. */
function refusalReason(err: unknown): string | null {
	if (err instanceof z.ZodError)
		return err.issues
			.map((i) => `${i.path.join(".") || "payload"}: ${i.message}`)
			.join("; ");
	if (
		err instanceof AnswerRefused ||
		err instanceof RepertoireEditRefused ||
		err instanceof SettingRefused
	)
		return err.message;
	return null;
}

/** Store one parsed entry through the appender of its kind. */
async function appendEntry(
	tx: Tx,
	send: Send,
	playerId: string,
	e: ParsedEntry,
): Promise<void> {
	const madeAt = new Date(e.madeAt);
	switch (e.kind) {
		case "answer":
			await appendAnswer(tx, playerId, {
				id: e.id,
				madeAt,
				deviceId: e.deviceId,
				payload: e.payload,
			});
			return;
		case "repertoire_edit":
			await appendRepertoireEdit(tx, send, playerId, {
				id: e.id,
				madeAt: e.madeAt,
				deviceId: e.deviceId,
				payload: e.payload as unknown as RepertoireEditPayload,
			});
			return;
		case "setting": {
			const p = settingPayloadSchema.parse(e.payload);
			// A reminder time stands only beside a subscription that sends it
			// (reminder.off): a device that still shows reminders on may move
			// the time after another device turned them off.
			if (p.key === "reminder_time" && p.value !== null) {
				const [held] = await tx
					.select({ endpoint: pushSubscription.endpoint })
					.from(pushSubscription)
					.where(eq(pushSubscription.playerId, playerId))
					.limit(1);
				if (!held) throw new SettingRefused("reminders are off");
			}
			await appendSetting(tx, playerId, {
				id: e.id,
				key: p.key,
				value: p.value,
				madeAt,
				deviceId: e.deviceId,
			});
			return;
		}
	}
}

/**
 * Merge a batch of the device's log entries (`log.merge-by-id`,
 * `log.append-only`, `edits.logged`, `settings.logged`). All or nothing: one
 * entry that fails the schema or its kind's rules stores none of them, and
 * the answer lists every such entry. An entry the server already holds is
 * skipped, so a resend stores nothing and runs no side effect again; its id
 * is in `stored` all the same. Entries apply in `(madeAt, id)` order, so an
 * Answer to an Opening Drill follows the edit that made it.
 *
 * `send` queues the Repertoire builds that edits ask for; they go out only
 * after the batch commits.
 */
export async function pushEntries(
	db: Db,
	playerId: string,
	entries: unknown[],
	send: Send = getSend(),
): Promise<PushResult> {
	if (
		entries.some((raw) => {
			const v = rawVersion(raw);
			// Older formats stay readable (safety.version-upgrade); only a
			// newer one than this build knows asks the device to update.
			return typeof v === "number" && v > LOG_ENTRY_VERSION;
		})
	)
		return { kind: "upgrade" };

	const invalid: { id: string; reason: string }[] = [];
	const parsed: ParsedEntry[] = [];
	for (const raw of entries) {
		const result = logEntrySchema.safeParse(raw);
		if (result.success) parsed.push(result.data);
		else
			invalid.push({
				id: rawId(raw),
				reason: refusalReason(result.error) ?? "invalid",
			});
	}
	parsed.sort((a, b) => {
		const t = Date.parse(a.madeAt) - Date.parse(b.madeAt);
		return t !== 0 ? t : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
	});
	const ids = [...new Set(parsed.map((e) => e.id))];

	const queued: Parameters<Send>[] = [];
	const deferred: Send = async (...args) => {
		queued.push(args);
	};
	try {
		const stored = await db.transaction(async (tx) => {
			await tx.insert(player).values({ id: playerId }).onConflictDoNothing();
			const held =
				ids.length === 0
					? []
					: await tx
							.select({ id: logEntry.id, playerId: logEntry.playerId })
							.from(logEntry)
							.where(inArray(logEntry.id, ids));
			const known = new Set<string>();
			for (const row of held) {
				if (row.playerId === playerId) known.add(row.id);
				else invalid.push({ id: row.id, reason: "id is taken" });
			}
			const taken = new Set(
				held.filter((r) => r.playerId !== playerId).map((r) => r.id),
			);
			for (const e of parsed) {
				if (known.has(e.id) || taken.has(e.id)) continue;
				try {
					await appendEntry(tx, deferred, playerId, e);
					known.add(e.id);
				} catch (err) {
					const reason = refusalReason(err);
					if (reason === null) throw err;
					invalid.push({ id: e.id, reason });
				}
			}
			if (invalid.length > 0) throw new BatchRefused();
			return [...known];
		});
		for (const args of queued) await send(...args);
		return { kind: "ok", stored };
	} catch (err) {
		if (err instanceof BatchRefused) return { kind: "invalid", invalid };
		throw err;
	}
}

// Pull

/** A row picked for the page: its table (or "entry"), key and seq. */
interface Picked {
	seq: number;
	build: () => Change | (LogEntry & { seq: number });
}

const xid = (n: number) => sql`${String(n)}::text::xid8`;

/**
 * One page of what changed for the Player since `q.cursor`
 * (`mirror.incremental`, `log.all-devices`). Runs in one REPEATABLE READ
 * read-only transaction, so every row and `head` come from one snapshot.
 *
 * A pass is a run of pages that share one watermark X: the first page takes
 * X from its own snapshot, later pages get it back as `passXmin` and resume
 * after the last seq sent (`after`). Each page selects rows with
 * `tx >= cursor` and `seq > after`, in seq order, at most `limit` (a Game
 * bundle counts as one). When a page is not full the pass ends with
 * `cursor = X`; a row committed during the pass under a seq below `after`
 * has `tx >= X`, so the next pass sends it.
 */
export async function pullPage(
	db: Db,
	playerId: string,
	q: PullQuery,
): Promise<PullResponse> {
	const after = q.after ?? 0;
	const limit = q.limit;
	return db.transaction(
		async (tx) => {
			let xmin = q.passXmin;
			if (xmin === undefined) {
				const [row] = (await tx.execute(
					sql`select pg_snapshot_xmin(pg_current_snapshot())::text as xmin`,
				)) as unknown as { xmin: string }[];
				xmin = Number(row?.xmin);
			}
			const since = xid(q.cursor);

			const [
				drills,
				games,
				bases,
				weeks,
				accounts,
				tombstones,
				settings,
				entries,
				head,
			] = await Promise.all([
				tx
					.select({
						d: drill,
						p: {
							id: puzzle.id,
							fen: puzzle.fen,
							moves: puzzle.moves,
							rating: puzzle.rating,
							themes: puzzle.themes,
						},
					})
					.from(drill)
					.leftJoin(puzzle, sql`${puzzle.id} = ${drill.source}->>'puzzleId'`)
					.where(
						and(
							eq(drill.playerId, playerId),
							sql`${drill.tx} >= ${since}`,
							sql`${drill.seq} > ${after}`,
						),
					)
					.orderBy(asc(drill.seq))
					.limit(limit),
				tx
					.select({ gameId: playerGame.gameId, seq: playerGame.seq })
					.from(playerGame)
					.where(
						and(
							eq(playerGame.playerId, playerId),
							sql`${playerGame.tx} >= ${since}`,
							sql`${playerGame.seq} > ${after}`,
						),
					)
					.orderBy(asc(playerGame.seq))
					.limit(limit),
				tx
					.select()
					.from(repertoireBase)
					.where(
						and(
							eq(repertoireBase.playerId, playerId),
							sql`${repertoireBase.tx} >= ${since}`,
							sql`${repertoireBase.seq} > ${after}`,
						),
					)
					.orderBy(asc(repertoireBase.seq))
					.limit(limit),
				tx
					.select()
					.from(weaknessWeek)
					.where(
						and(
							eq(weaknessWeek.playerId, playerId),
							sql`${weaknessWeek.tx} >= ${since}`,
							sql`${weaknessWeek.seq} > ${after}`,
						),
					)
					.orderBy(asc(weaknessWeek.seq))
					.limit(limit),
				tx
					.select()
					.from(linkedAccount)
					.where(
						and(
							eq(linkedAccount.playerId, playerId),
							sql`${linkedAccount.tx} >= ${since}`,
							sql`${linkedAccount.seq} > ${after}`,
						),
					)
					.orderBy(asc(linkedAccount.seq))
					.limit(limit),
				tx
					.select()
					.from(syncTombstone)
					.where(
						and(
							eq(syncTombstone.playerId, playerId),
							sql`${syncTombstone.tx} >= ${since}`,
							sql`${syncTombstone.seq} > ${after}`,
						),
					)
					.orderBy(asc(syncTombstone.seq))
					.limit(limit),
				tx
					.select({
						key: appSetting.key,
						value: appSetting.value,
						seq: appSetting.seq,
					})
					.from(appSetting)
					.where(
						and(
							sql`${appSetting.tx} >= ${since}`,
							sql`${appSetting.seq} > ${after}`,
						),
					)
					.orderBy(asc(appSetting.seq))
					.limit(limit),
				tx
					.select()
					.from(logEntry)
					.where(
						and(
							eq(logEntry.playerId, playerId),
							sql`${logEntry.tx} >= ${since}`,
							sql`${logEntry.seq} > ${after}`,
						),
					)
					.orderBy(asc(logEntry.seq))
					.limit(limit),
				headSeq(tx, playerId),
			]);

			const picked: Picked[] = [];
			const gameIds: string[] = [];
			const bundles = new Map<string, GameBundle>();
			for (const { d, p } of drills)
				picked.push({
					seq: d.seq,
					build: () => ({
						table: "drill",
						key: d.id,
						seq: d.seq,
						row: {
							id: d.id,
							kind: d.kind,
							source: d.source,
							area: d.area,
							phase: d.phase,
							addedAt: d.addedAt.toISOString(),
							retiredAt: d.retiredAt?.toISOString() ?? null,
							puzzle: d.kind === "puzzle" && p ? p : null,
						} satisfies DrillRow,
					}),
				});
			for (const g of games)
				picked.push({
					seq: g.seq,
					build: () => {
						const row = bundles.get(g.gameId);
						if (!row) throw new Error(`no bundle for ${g.gameId}`);
						return { table: "player_game", key: g.gameId, seq: g.seq, row };
					},
				});
			for (const b of bases)
				picked.push({
					seq: b.seq,
					build: () => ({
						table: "repertoire_base",
						key: b.colour,
						seq: b.seq,
						row: {
							colour: b.colour,
							tree: b.tree,
							builtAt: b.builtAt.toISOString(),
							inputsHash: b.inputsHash,
						} satisfies RepertoireBaseWire,
					}),
				});
			for (const w of weeks)
				picked.push({
					seq: w.seq,
					build: () => ({
						table: "weakness_week",
						key: `${w.weekStart}:${w.candidate}`,
						seq: w.seq,
						row: {
							weekStart: w.weekStart,
							candidate: w.candidate,
							cost: w.cost,
							games: w.games,
							thresholds: w.thresholds,
							picked: w.picked,
						} satisfies WeaknessWeekWire,
					}),
				});
			for (const a of accounts)
				picked.push({
					seq: a.seq,
					build: () => ({
						table: "linked_account",
						key: a.username,
						seq: a.seq,
						row: {
							username: a.username,
							active: a.active,
							linkedAt: a.linkedAt.toISOString(),
							setAsideAt: a.setAsideAt?.toISOString() ?? null,
							backfillState: a.backfillState,
							lastCheckAt: a.lastCheckAt?.toISOString() ?? null,
						} satisfies LinkedAccountWire,
					}),
				});
			for (const t of tombstones)
				picked.push({
					seq: t.seq,
					build: () =>
						({
							table: t.tableName as SyncTable,
							key: t.key,
							seq: t.seq,
							deleted: true,
						}) as Change,
				});
			for (const s of settings)
				picked.push({
					seq: s.seq,
					build: () => ({
						table: "app_setting",
						key: s.key,
						seq: s.seq,
						row: { key: s.key, value: s.value } satisfies AppSettingWire,
					}),
				});
			for (const e of entries)
				picked.push({
					seq: e.seq,
					build: () => ({
						id: e.id,
						v: e.v,
						kind: e.kind as LogEntry["kind"],
						madeAt: e.madeAt.toISOString(),
						deviceId: e.deviceId,
						payload: e.payload as
							| AnswerPayload
							| RepertoireEditPayload
							| SettingPayload,
						seq: e.seq,
					}),
				});

			picked.sort((a, b) => a.seq - b.seq);
			const page = picked.slice(0, limit);
			const pageSeqs = new Set(page.map((p) => p.seq));
			for (const g of games) if (pageSeqs.has(g.seq)) gameIds.push(g.gameId);
			for (const b of await gameBundles(tx, playerId, gameIds))
				bundles.set(b.gameId, b);

			const changes: Change[] = [];
			const pageEntries: (LogEntry & { seq: number })[] = [];
			for (const p of page) {
				const item = p.build();
				if ("table" in item) changes.push(item);
				else pageEntries.push(item);
			}
			const full = page.length >= limit;
			const last = page.at(-1)?.seq ?? after;
			return {
				changes,
				entries: pageEntries,
				cursor: full ? q.cursor : xmin,
				head,
				more: full,
				pass: full ? { xmin, after: last } : null,
			};
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}

/** The highest seq among the Player's synced rows, entries, tombstones and app_setting. */
async function headSeq(tx: Tx, playerId: string): Promise<number> {
	const [row] = (await tx.execute(sql`
		select greatest(
			(select max(seq) from drill where player_id = ${playerId}),
			(select max(seq) from player_game where player_id = ${playerId}),
			(select max(seq) from repertoire_base where player_id = ${playerId}),
			(select max(seq) from weakness_week where player_id = ${playerId}),
			(select max(seq) from linked_account where player_id = ${playerId}),
			(select max(seq) from log_entry where player_id = ${playerId}),
			(select max(seq) from sync_tombstone where player_id = ${playerId}),
			(select max(seq) from app_setting),
			0
		)::text as head
	`)) as unknown as { head: string }[];
	return Number(row?.head ?? 0);
}

/**
 * The Game bundles of `gameIds` as the Player sees them: the Game with its
 * moves (005 `report.board`), its Analysis state and budget, and the flag and Mistakes of the Player's colour, each
 * Mistake with the principal variation at its ply, every move's score and
 * its Combination checks once they exist (`mirror.combination`).
 */
async function gameBundles(
	tx: Tx,
	playerId: string,
	gameIds: string[],
): Promise<GameBundle[]> {
	if (gameIds.length === 0) return [];
	const rows = await tx
		.select({ pg: playerGame, g: game, a: analysis, f: gameFlag })
		.from(playerGame)
		.innerJoin(game, eq(game.id, playerGame.gameId))
		.leftJoin(analysis, eq(analysis.gameId, playerGame.gameId))
		.leftJoin(
			gameFlag,
			and(
				eq(gameFlag.gameId, playerGame.gameId),
				eq(gameFlag.colour, playerGame.colour),
			),
		)
		.where(
			and(
				eq(playerGame.playerId, playerId),
				inArray(playerGame.gameId, gameIds),
			),
		);
	const mistakes = await tx
		.select({ m: mistake, pv: positionEval.pv })
		.from(mistake)
		.innerJoin(
			playerGame,
			and(
				eq(playerGame.playerId, playerId),
				eq(playerGame.gameId, mistake.gameId),
				eq(playerGame.colour, mistake.colour),
			),
		)
		.leftJoin(
			positionEval,
			and(
				eq(positionEval.gameId, mistake.gameId),
				eq(positionEval.ply, mistake.ply),
			),
		)
		.where(inArray(mistake.gameId, gameIds))
		.orderBy(asc(mistake.gameId), asc(mistake.ply));
	const evals =
		mistakes.length === 0
			? []
			: await tx
					.select({
						gameId: moveEval.gameId,
						ply: moveEval.ply,
						uci: moveEval.uci,
						cp: moveEval.cp,
						mate: moveEval.mate,
					})
					.from(moveEval)
					// The same Mistakes as above, by join: one bind per Game,
					// not two per Mistake.
					.innerJoin(
						mistake,
						and(
							eq(mistake.gameId, moveEval.gameId),
							eq(mistake.ply, moveEval.ply),
						),
					)
					.innerJoin(
						playerGame,
						and(
							eq(playerGame.playerId, playerId),
							eq(playerGame.gameId, mistake.gameId),
							eq(playerGame.colour, mistake.colour),
						),
					)
					.where(inArray(mistake.gameId, gameIds))
					.orderBy(asc(moveEval.uci));
	const scores = new Map<string, GameBundle["mistakes"][number]["moveEvals"]>();
	for (const e of evals) {
		const key = `${e.gameId}:${e.ply}`;
		const list = scores.get(key) ?? [];
		list.push({ uci: e.uci, cp: e.cp, mate: e.mate });
		scores.set(key, list);
	}
	const combos = await combinationViews(
		tx,
		mistakes.map(({ m }) => m),
	);
	const byGame = new Map<string, GameBundle["mistakes"]>();
	for (const { m, pv } of mistakes) {
		const list = byGame.get(m.gameId) ?? [];
		list.push({
			ply: m.ply,
			fen: m.fen,
			played: m.played,
			best: m.best,
			pv: pv ?? [],
			winBefore: m.winBefore,
			winAfter: m.winAfter,
			loss: m.loss,
			phase: m.phase,
			tags: m.tags,
			area: m.area,
			clockLeftCs: m.clockLeftCs,
			spentCs: m.spentCs,
			ready: m.ready,
			createdAt: m.createdAt.toISOString(),
			moveEvals: scores.get(`${m.gameId}:${m.ply}`) ?? [],
			...withCombination(combos.get(`${m.gameId}:${m.ply}`)),
		});
		byGame.set(m.gameId, list);
	}
	return rows.map(({ pg, g, a, f }) => ({
		gameId: pg.gameId,
		username: pg.username,
		colour: pg.colour,
		source: pg.source,
		game: {
			url: g.url,
			white: g.white,
			black: g.black,
			whiteRating: g.whiteRating,
			blackRating: g.blackRating,
			timeClass: g.timeClass,
			timeControl: g.timeControl,
			endTime: g.endTime.toISOString(),
			whiteResult: g.whiteResult,
			blackResult: g.blackResult,
		},
		moves: g.moves,
		analysis: a
			? {
					state: a.state,
					derivedAt: a.derivedAt?.toISOString() ?? null,
					quick: a.budget === "fast",
				}
			: null,
		flag: f
			? { peakWin: f.peakWin, missedWin: f.missedWin, result: f.result }
			: null,
		mistakes: byGame.get(pg.gameId) ?? [],
	}));
}

// Puzzle reserve

/**
 * Up to `r.need` puzzles for the device's reserve of `r.candidate`
 * (`mirror.puzzle-reserve`): rated within PUZZLE_RATING_BAND of the
 * Player's puzzle rating (`puzzle.player-rating`), with a theme of the
 * candidate (any theme when it names none), never a Drill of the Player and
 * not in `r.have`, in 002's pool order (by id). `exhausted` when fewer
 * exist.
 */
export async function reservePuzzles(
	db: Db,
	playerId: string,
	r: PuzzlesRequest,
): Promise<PuzzlesResponse> {
	const rating = puzzleRating(await ratingGames(db, playerId));
	const themes = CANDIDATE_THEMES[r.candidate];
	const rows = await db
		.select({
			id: puzzle.id,
			fen: puzzle.fen,
			moves: puzzle.moves,
			rating: puzzle.rating,
			themes: puzzle.themes,
		})
		.from(puzzle)
		.where(
			and(
				gte(puzzle.rating, rating - PUZZLE_RATING_BAND),
				lte(puzzle.rating, rating + PUZZLE_RATING_BAND),
				themes.length > 0
					? arrayOverlaps(puzzle.themes, [...themes])
					: undefined,
				r.have.length > 0 ? notInArray(puzzle.id, r.have) : undefined,
				notExists(
					db
						.select({ one: sql`1` })
						.from(drill)
						.where(
							and(
								eq(drill.playerId, playerId),
								sql`${drill.id} = 'p:' || ${puzzle.id}`,
							),
						),
				),
			),
		)
		.orderBy(asc(puzzle.id))
		.limit(r.need);
	const puzzles: PuzzleInfo[] = rows;
	return { puzzles, exhausted: puzzles.length < r.need };
}
