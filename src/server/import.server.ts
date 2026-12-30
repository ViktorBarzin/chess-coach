/**
 * Backfill and ongoing import of chess.com Games (spec 001 `backfill.*`,
 * `import.*`; plan "chess.com client").
 *
 * One `chesscom` job checks one username for every Player whose active
 * Linked Account it is:
 *
 * - An account with no Backfill total yet gets its Backfill: the archive
 *   list is walked from the newest month back until 300 blitz and rapid
 *   Games are found (`backfill.scope`).
 * - Every other account gets the Games that ended since its last check
 *   (`import.new-games`, `link.switch-back`).
 *
 * Months are loaded through one rule (`import.conditional-fetch`): a closed
 * month already fetched complete comes from the database; the current month,
 * the previous month during the first UTC day and any month not yet complete
 * are fetched with their stored ETag. Every eligible Game of a fetched month
 * is stored, keyed by chess.com's ID (`import.one-copy`), so a stored ETag or
 * a complete month always means "the database holds this month".
 */
import { getLogger } from "@viktorbarzin/log";
import { and, eq, gt, gte, lt, or, sql } from "drizzle-orm";

import { queryKeys } from "#/lib/query-keys";
import {
	ChesscomBusy,
	type ChesscomClient,
	createChesscomClient,
} from "#/server/chesscom.server";
import {
	chesscomArchive,
	game,
	importStatus,
	linkedAccount,
	player,
	playerGame,
} from "#/server/db/schema.server";
import type { Db, Tx } from "#/server/db.server";
import { enqueueGameAnalysis } from "#/server/engine-queue.server";
import {
	addCheckGames,
	failCheck,
	finishCheck,
	startCheck,
} from "#/server/import-check.server";
import type { ChesscomJob, JobDeps, Send } from "#/server/jobs/queues.server";
import { ACTIVE_MS, isActive } from "#/server/player.server";
import { realtime } from "#/server/realtime.server";

const log = getLogger("chess-coach.import");

/** The Backfill imports at most this many Games (`backfill.scope`). */
export const BACKFILL_GAMES = 300;
const ACTIVE_CHECK_MS = 15 * 60_000;
const IDLE_CHECK_MS = 86400_000;
const ON_OPEN_CHECK_MS = 5 * 60_000;
/**
 * A Game that ended longer than this before its check is a catch-up, such as
 * the Games of an account switched back to after months away. It is queued
 * with the Backfills, so it cannot hold up other active Players' new Games
 * (`queue.new-games-first`). The daily check of an idle Player keeps a
 * regular gap within it.
 */
const NEW_GAME_MS = IDLE_CHECK_MS;
/**
 * chess.com files a Game in its archive a few seconds after it ends (the
 * current month has max-age 5 s), so a Game that ended just before a check
 * can appear only after it. Each check looks back this far before the last
 * one; Games already linked are skipped by the player_game key.
 */
export const ARCHIVE_LAG_MS = 10 * 60_000;

interface GameRef {
	id: string;
	endTime: Date;
	white: string;
	black: string;
}

type Account = {
	playerId: string;
	username: string;
	backfillState: "running" | "done";
	backfillTotal: number | null;
	linkedAt: Date;
	lastCheckAt: Date | null;
	lastSeenAt: Date;
};

/** `YYYY/MM` of a Date in UTC: the archive month chess.com files a Game under. */
export function monthOf(date: Date): string {
	return `${date.getUTCFullYear()}/${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function monthStart(month: string): Date {
	const [y, m] = month.split("/").map(Number);
	return new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, 1));
}

function nextMonth(month: string): string {
	const start = monthStart(month);
	return monthOf(
		new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1)),
	);
}

function previousMonth(month: string): string {
	const start = monthStart(month);
	return monthOf(
		new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() - 1, 1)),
	);
}

/** Every month from `from` to `to`, inclusive, ascending. */
function monthsBetween(from: string, to: string): string[] {
	const months: string[] = [];
	for (let m = from; m <= to; m = nextMonth(m)) months.push(m);
	return months;
}

/**
 * Loads the eligible Games of one username's months, fetching only what
 * `import.conditional-fetch` allows. Each month is loaded once per job.
 */
function monthLoader(
	db: Db,
	client: ChesscomClient,
	username: string,
	now: Date,
) {
	const current = monthOf(now);
	const previous = previousMonth(current);
	const loaded = new Map<string, Promise<GameRef[]>>();

	async function fetchIfDue(month: string): Promise<void> {
		const [stored] = await db
			.select()
			.from(chesscomArchive)
			.where(
				and(
					eq(chesscomArchive.username, username),
					eq(chesscomArchive.month, month),
				),
			);
		const closed = month < current;
		const due =
			!closed ||
			!stored?.complete ||
			(month === previous && now.getUTCDate() === 1);
		if (!due) return;
		const result = await client.month(username, month, stored?.etag ?? null);
		await db.transaction(async (tx) => {
			if (result.kind === "games" && result.games.length > 0)
				await tx
					.insert(game)
					.values(
						result.games.map((g) => ({
							id: g.id,
							url: g.url,
							white: g.white,
							black: g.black,
							whiteRating: g.whiteRating,
							blackRating: g.blackRating,
							timeClass: g.timeClass,
							timeControl: g.timeControl,
							endTime: g.endTime,
							whiteResult: g.whiteResult,
							blackResult: g.blackResult,
							moves: g.moves,
							clocksCs: g.clocksCs,
							pgn: g.pgn,
						})),
					)
					.onConflictDoNothing();
			// A 304 for a closed month also proves the stored copy is final:
			// it equals what chess.com serves now that the month has ended.
			const etag =
				result.kind === "games" ? result.etag : (stored?.etag ?? null);
			await tx
				.insert(chesscomArchive)
				.values({ username, month, etag, complete: closed, fetchedAt: now })
				.onConflictDoUpdate({
					target: [chesscomArchive.username, chesscomArchive.month],
					set: { etag, complete: closed, fetchedAt: now },
				});
		});
	}

	async function load(month: string): Promise<GameRef[]> {
		await fetchIfDue(month);
		const start = monthStart(month);
		const end = monthStart(nextMonth(month));
		return db
			.select({
				id: game.id,
				endTime: game.endTime,
				white: game.white,
				black: game.black,
			})
			.from(game)
			.where(
				and(
					or(eq(game.white, username), eq(game.black, username)),
					gte(game.endTime, start),
					lt(game.endTime, end),
				),
			);
	}

	return (month: string): Promise<GameRef[]> => {
		let games = loaded.get(month);
		if (!games) {
			games = load(month);
			loaded.set(month, games);
		}
		return games;
	};
}

const newestFirst = (a: GameRef, b: GameRef) =>
	b.endTime.getTime() - a.endTime.getTime() || a.id.localeCompare(b.id);

/** Link `games` to the Player and queue each one newly linked; returns their ids. */
async function linkGames(
	tx: Tx,
	account: Account,
	games: GameRef[],
	source: "backfill" | "new",
	priority: 0 | 2,
): Promise<string[]> {
	if (games.length === 0) return [];
	const inserted = await tx
		.insert(playerGame)
		.values(
			games.map((g) => ({
				playerId: account.playerId,
				gameId: g.id,
				username: account.username,
				colour:
					g.white === account.username
						? ("white" as const)
						: ("black" as const),
				source,
			})),
		)
		.onConflictDoNothing()
		.returning({ gameId: playerGame.gameId });
	for (const { gameId } of inserted)
		await enqueueGameAnalysis(tx, {
			gameId,
			playerId: account.playerId,
			priority,
		});
	return inserted.map((row) => row.gameId);
}

async function invalidateBackfill(tx: Tx, playerId: string): Promise<void> {
	await realtime.publishInTx(tx, playerId, {
		type: "invalidate",
		keys: [queryKeys.backfill],
		source: null,
	});
}

/** Walk the archives newest month first until 300 eligible Games (`backfill.scope`). */
async function backfill(
	deps: JobDeps,
	client: ChesscomClient,
	load: (month: string) => Promise<GameRef[]>,
	username: string,
	accounts: Account[],
): Promise<void> {
	const months = await client.archives(username);
	const found: GameRef[] = [];
	for (const month of [...months].reverse()) {
		found.push(...(await load(month)));
		if (found.length >= BACKFILL_GAMES) break;
	}
	const picked = found.sort(newestFirst).slice(0, BACKFILL_GAMES);
	const now = deps.now();
	for (const account of accounts)
		await deps.db.transaction(async (tx) => {
			await linkGames(tx, account, picked, "backfill", 2);
			// The total counts this username's rows, not `picked`: a picked
			// Game the Player already holds under another username keeps that
			// row (one row per Player and Game), and closing the Backfill
			// counts rows of this username.
			const [row] = await tx
				.select({ total: sql<number>`count(*)::int` })
				.from(playerGame)
				.where(
					and(
						eq(playerGame.playerId, account.playerId),
						eq(playerGame.username, username),
						eq(playerGame.source, "backfill"),
					),
				);
			const total = row?.total ?? 0;
			await tx
				.update(linkedAccount)
				.set({
					backfillTotal: total,
					backfillState: total === 0 ? "done" : "running",
					lastCheckAt: now,
				})
				.where(
					and(
						eq(linkedAccount.playerId, account.playerId),
						eq(linkedAccount.username, username),
					),
				);
			await invalidateBackfill(tx, account.playerId);
		});
}

/**
 * Games that ended since the account's last check (`import.new-games`,
 * `link.switch-back`). The Games linked at priority 0 are the new Games of
 * Import Check `checkId` (005 `push.after-check`).
 */
async function importNew(
	deps: JobDeps,
	load: (month: string) => Promise<GameRef[]>,
	username: string,
	accounts: Account[],
	checkId: string,
): Promise<void> {
	const now = deps.now();
	for (const account of accounts) {
		const since = new Date(
			(account.lastCheckAt ?? account.linkedAt).getTime() - ARCHIVE_LAG_MS,
		);
		const games: GameRef[] = [];
		for (const month of monthsBetween(monthOf(since), monthOf(now)))
			games.push(...(await load(month)));
		const fresh = games.filter((g) => g.endTime > since);
		// Priority 0 for a new Game of an active Player, 2 for the rest.
		const cutoff = new Date(now.getTime() - NEW_GAME_MS);
		const urgent = isActive(account.lastSeenAt, now)
			? fresh.filter((g) => g.endTime > cutoff)
			: [];
		const later = fresh.filter((g) => !urgent.includes(g));
		await deps.db.transaction(async (tx) => {
			const found = await linkGames(tx, account, urgent, "new", 0);
			await addCheckGames(tx, checkId, found);
			const added =
				found.length + (await linkGames(tx, account, later, "new", 2)).length;
			await tx
				.update(linkedAccount)
				.set({ lastCheckAt: now })
				.where(
					and(
						eq(linkedAccount.playerId, account.playerId),
						eq(linkedAccount.username, username),
					),
				);
			if (added > 0) await invalidateBackfill(tx, account.playerId);
		});
	}
}

/**
 * The `chesscom` job: Backfill or new Games for every Player whose active
 * Linked Account is `data.username`. When chess.com is busy the job ends
 * quietly; `scheduleChecks` sends it again once the backoff runs out.
 *
 * When any of those accounts is past its Backfill, the run is an Import
 * Check (005): its `import_check` row is committed before chess.com is
 * asked, and ends finished, or failed with the reason (`status.line`).
 * A Backfill alone writes no row.
 */
export async function runChesscomJob(
	deps: JobDeps,
	data: ChesscomJob,
): Promise<void> {
	const client = createChesscomClient(deps.db);
	const username = data.username.toLowerCase();
	const accounts: Account[] = await deps.db
		.select({
			playerId: linkedAccount.playerId,
			username: linkedAccount.username,
			backfillState: linkedAccount.backfillState,
			backfillTotal: linkedAccount.backfillTotal,
			linkedAt: linkedAccount.linkedAt,
			lastCheckAt: linkedAccount.lastCheckAt,
			lastSeenAt: player.lastSeenAt,
		})
		.from(linkedAccount)
		.innerJoin(player, eq(player.id, linkedAccount.playerId))
		.where(
			and(eq(linkedAccount.username, username), eq(linkedAccount.active, true)),
		);
	if (accounts.length === 0) return;

	const load = monthLoader(deps.db, client, username, deps.now());
	const backfilling = accounts.filter(
		(a) => a.backfillState === "running" && a.backfillTotal === null,
	);
	const checking = accounts.filter((a) => !backfilling.includes(a));
	const checkId =
		checking.length > 0
			? await startCheck(deps.db, username, data.startedBy ?? "app", deps.now())
			: null;
	try {
		if (backfilling.length > 0)
			await backfill(deps, client, load, username, backfilling);
		if (checkId !== null) {
			await importNew(deps, load, username, checking, checkId);
			await finishCheck(deps.db, checkId, username, deps.now());
		}
	} catch (error) {
		if (checkId !== null)
			await failCheck(
				deps.db,
				checkId,
				username,
				deps.now(),
				error instanceof ChesscomBusy
					? `chess.com ${error.status}`
					: error instanceof Error
						? error.message
						: String(error),
			);
		if (!(error instanceof ChesscomBusy)) throw error;
		log.warning("chess.com busy, check deferred", {
			username,
			status: error.status,
			retry_at: error.retryAt.toISOString(),
		});
		// Players see "chess.com is not answering, retrying" (`import.backs-off`).
		await deps.db.transaction(async (tx) => {
			for (const account of accounts)
				await invalidateBackfill(tx, account.playerId);
		});
	}
}

/**
 * The every-minute cron (`import.active-cadence`): queue a check for each
 * username whose last check is older than 15 minutes for an active Player
 * or a day for the rest, or that has never been checked. Nothing is queued
 * while chess.com backs off. Returns the number of checks queued.
 */
export async function scheduleChecks(deps: JobDeps): Promise<number> {
	const now = deps.now();
	const [status] = await deps.db
		.select({ delayedUntil: importStatus.delayedUntil })
		.from(importStatus);
	if (status?.delayedUntil && status.delayedUntil > now) return 0;
	const activeSince = new Date(now.getTime() - ACTIVE_MS);
	const rows = await deps.db
		.selectDistinct({ username: linkedAccount.username })
		.from(linkedAccount)
		.innerJoin(player, eq(player.id, linkedAccount.playerId))
		.where(
			and(
				eq(linkedAccount.active, true),
				or(
					sql`${linkedAccount.lastCheckAt} is null`,
					lt(
						linkedAccount.lastCheckAt,
						new Date(now.getTime() - IDLE_CHECK_MS),
					),
					and(
						gt(player.lastSeenAt, activeSince),
						lt(
							linkedAccount.lastCheckAt,
							new Date(now.getTime() - ACTIVE_CHECK_MS),
						),
					),
				),
			),
		);
	for (const { username } of rows)
		await deps.send(
			"chesscom",
			{ kind: "check", username },
			{ singletonKey: username },
		);
	return rows.length;
}

/** Opening the app checks for new Games when the last check is older than 5 minutes (US2.7). */
export async function maybeCheckOnOpen(
	db: Db,
	send: Send,
	playerId: string,
	now: Date,
): Promise<void> {
	const [account] = await db
		.select({
			username: linkedAccount.username,
			lastCheckAt: linkedAccount.lastCheckAt,
		})
		.from(linkedAccount)
		.where(
			and(eq(linkedAccount.playerId, playerId), eq(linkedAccount.active, true)),
		);
	if (!account) return;
	if (
		account.lastCheckAt !== null &&
		now.getTime() - account.lastCheckAt.getTime() <= ON_OPEN_CHECK_MS
	)
		return;
	await send(
		"chesscom",
		{ kind: "check", username: account.username },
		{ singletonKey: account.username },
	);
}
