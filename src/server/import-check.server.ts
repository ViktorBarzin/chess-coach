/**
 * The Import Check record (spec 005 `check.*`, `status.*`, `report.eta`;
 * research R1, R2).
 *
 * The `chesscom` check job writes one `import_check` row per run
 * (`startCheck`, `finishCheck`, `failCheck`), with an `import_check_game`
 * row for each Game it queued at priority 0. A Player's tap goes through
 * `checkNowFor`, which only queues that same job: nothing is sent to
 * chess.com from the request. `checkStatusFor` builds the status line and
 * the minutes left of every new Game of the Player still waiting or being
 * Analysed.
 */
import { and, desc, eq, sql } from "drizzle-orm";

import { queryKeys } from "#/lib/query-keys";
import type { CheckNowResult, CheckStatusView } from "#/lib/views";
import {
	importCheck,
	importCheckGame,
	importStatus,
	linkedAccount,
} from "#/server/db/schema.server";
import type { Db, Tx } from "#/server/db.server";
import type { Send } from "#/server/jobs/queues.server";
import { QUEUES } from "#/server/jobs/queues.server";
import { realtime } from "#/server/realtime.server";

/** `check.cooldown`: a Player's tap disables the button this long. */
export const CHECK_COOLDOWN_MS = 60_000;
/**
 * A check with neither end set counts as running only this long after it
 * started: pg-boss fails a `chesscom` job after its expireInSeconds, and a
 * job that crashed must not hold the button forever (`check.one-at-a-time`).
 */
export const CHECK_RUNNING_MS = QUEUES.chesscom.expireInSeconds * 1000;
/** Speed when no deep Analysis finished lately: 2,000,000 nodes on 4 threads (docs/adr/0005). */
export const DEFAULT_POSITIONS_PER_SECOND = 0.25;
/** The deep Analyses the speed is taken from, and how old they may be. */
const SPEED_SAMPLE = 10;
const SPEED_WINDOW_MS = 7 * 86_400_000;

/** Tell every Player linked to `username` that its Import Check moved (`status.live`). */
export async function publishChecks(tx: Tx, username: string): Promise<void> {
	const players = await tx
		.select({ playerId: linkedAccount.playerId })
		.from(linkedAccount)
		.where(
			and(eq(linkedAccount.username, username), eq(linkedAccount.active, true)),
		);
	for (const { playerId } of players)
		await realtime.publishInTx(tx, playerId, {
			type: "invalidate",
			keys: [queryKeys.checks],
			source: null,
		});
}

/** Record that a check of `username` started; committed before chess.com is asked. */
export async function startCheck(
	db: Db,
	username: string,
	startedBy: "app" | "player",
	now: Date,
): Promise<string> {
	return db.transaction(async (tx) => {
		const [row] = await tx
			.insert(importCheck)
			.values({ username, startedBy, startedAt: now })
			.returning({ id: importCheck.id });
		if (!row) throw new Error("import_check insert returned no row");
		await publishChecks(tx, username);
		return row.id;
	});
}

/** The new Games of a check (`push.after-check`); a Game listed twice is kept once. */
export async function addCheckGames(
	tx: Tx,
	checkId: string,
	gameIds: string[],
): Promise<void> {
	if (gameIds.length === 0) return;
	await tx
		.insert(importCheckGame)
		.values(gameIds.map((gameId) => ({ checkId, gameId })))
		.onConflictDoNothing();
}

export async function finishCheck(
	db: Db,
	checkId: string,
	username: string,
	now: Date,
): Promise<void> {
	await db.transaction(async (tx) => {
		await tx
			.update(importCheck)
			.set({ finishedAt: now })
			.where(eq(importCheck.id, checkId));
		await publishChecks(tx, username);
	});
}

export async function failCheck(
	db: Db,
	checkId: string,
	username: string,
	now: Date,
	failure: string,
): Promise<void> {
	await db.transaction(async (tx) => {
		await tx
			.update(importCheck)
			.set({ failedAt: now, failure })
			.where(eq(importCheck.id, checkId));
		await publishChecks(tx, username);
	});
}

type CheckRow = typeof importCheck.$inferSelect;

/** Whether a check still runs at `now` (see CHECK_RUNNING_MS). */
function isRunning(check: CheckRow, now: Date): boolean {
	return (
		check.finishedAt === null &&
		check.failedAt === null &&
		check.startedAt.getTime() > now.getTime() - CHECK_RUNNING_MS
	);
}

async function activeAccount(db: Db | Tx, playerId: string) {
	const [account] = await db
		.select({
			username: linkedAccount.username,
			checkRequestedAt: linkedAccount.checkRequestedAt,
		})
		.from(linkedAccount)
		.where(
			and(eq(linkedAccount.playerId, playerId), eq(linkedAccount.active, true)),
		);
	return account ?? null;
}

async function delayedUntil(db: Db | Tx): Promise<Date | null> {
	const [status] = await db
		.select({ delayedUntil: importStatus.delayedUntil })
		.from(importStatus);
	return status?.delayedUntil ?? null;
}

async function latestCheck(
	db: Db | Tx,
	username: string,
): Promise<CheckRow | null> {
	const [row] = await db
		.select()
		.from(importCheck)
		.where(eq(importCheck.username, username))
		.orderBy(desc(importCheck.startedAt), desc(importCheck.id))
		.limit(1);
	return row ?? null;
}

/**
 * A Player's tap on "Check for new Games" (`check.button`). Refuses during
 * the cooldown, during chess.com's backoff and while a check of the account
 * runs; otherwise starts the cooldown and queues the same `chesscom` check
 * the app sends on its own. The linked_account row is locked, so two taps at
 * once queue one check.
 */
export async function checkNowFor(
	db: Db,
	send: Send,
	playerId: string,
	now: Date,
): Promise<CheckNowResult> {
	return db.transaction(async (tx) => {
		const [account] = await tx
			.select({
				username: linkedAccount.username,
				checkRequestedAt: linkedAccount.checkRequestedAt,
			})
			.from(linkedAccount)
			.where(
				and(
					eq(linkedAccount.playerId, playerId),
					eq(linkedAccount.active, true),
				),
			)
			.for("update");
		if (!account) return { state: "no-account" };
		const cooldownEnd = cooldownUntil(account.checkRequestedAt, now);
		if (cooldownEnd !== null)
			return { state: "cooldown", until: cooldownEnd.toISOString() };
		const delayed = await delayedUntil(tx);
		if (delayed !== null && delayed > now)
			return { state: "backoff", until: delayed.toISOString() };
		const latest = await latestCheck(tx, account.username);
		if (latest !== null && isRunning(latest, now)) return { state: "running" };
		await tx
			.update(linkedAccount)
			.set({ checkRequestedAt: now })
			.where(
				and(
					eq(linkedAccount.playerId, playerId),
					eq(linkedAccount.username, account.username),
				),
			);
		// Sent before the commit: a failed send rolls the cooldown back.
		await send(
			"chesscom",
			{ kind: "check", username: account.username, startedBy: "player" },
			{ singletonKey: account.username },
		);
		return { state: "started" };
	});
}

function cooldownUntil(requestedAt: Date | null, now: Date): Date | null {
	if (requestedAt === null) return null;
	const end = new Date(requestedAt.getTime() + CHECK_COOLDOWN_MS);
	return end > now ? end : null;
}

/** The status line of the Player's active Linked Account (`status.line`). */
export async function checkStatusFor(
	db: Db,
	playerId: string,
	now: Date,
): Promise<CheckStatusView> {
	const account = await activeAccount(db, playerId);
	if (account === null)
		return { latest: null, cooldownUntil: null, backoffUntil: null, eta: {} };
	const delayed = await delayedUntil(db);
	const check = await latestCheck(db, account.username);
	return {
		latest: check === null ? null : await latestView(db, check, now),
		cooldownUntil:
			cooldownUntil(account.checkRequestedAt, now)?.toISOString() ?? null,
		backoffUntil:
			delayed !== null && delayed > now ? delayed.toISOString() : null,
		eta: await etaFor(db, playerId, now),
	};
}

async function latestView(
	db: Db,
	check: CheckRow,
	now: Date,
): Promise<NonNullable<CheckStatusView["latest"]>> {
	const [counts] = (await db.execute(sql`
		select count(*)::int as new_games,
			count(*) filter (
				where a.state is null or a.state in ('queued', 'running')
					or (a.state = 'done' and a.derived_at is null)
			)::int as pending
		from import_check_game c
		left join analysis a on a.game_id = c.game_id
		where c.check_id = ${check.id}
	`)) as unknown as { new_games: number; pending: number }[];
	// A check pg-boss expired without an end is shown as failed when it expired.
	const expired =
		check.finishedAt === null &&
		check.failedAt === null &&
		!isRunning(check, now)
			? new Date(check.startedAt.getTime() + CHECK_RUNNING_MS)
			: null;
	const failedAt = check.failedAt ?? expired;
	return {
		startedBy: check.startedBy,
		startedAt: check.startedAt.toISOString(),
		state:
			failedAt !== null
				? "failed"
				: check.finishedAt !== null
					? "finished"
					: "running",
		finishedAt: (failedAt ?? check.finishedAt)?.toISOString() ?? null,
		newGames: counts?.new_games ?? 0,
		pending: counts?.pending ?? 0,
	};
}

/**
 * Positions per second over the last 10 deep Analyses that finished within
 * 7 days, pooled; DEFAULT_POSITIONS_PER_SECOND when there are none.
 */
export async function engineSpeed(db: Db | Tx, now: Date): Promise<number> {
	const rows = (await db.execute(sql`
		select coalesce(array_length(g.moves, 1), 0) + 1 as plies,
			extract(epoch from a.finished_at - a.started_at)::float8 as seconds
		from analysis a
		join game g on g.id = a.game_id
		where a.state = 'done' and a.budget = 'deep'
			and a.started_at is not null
			and a.finished_at > a.started_at
			and a.finished_at > ${new Date(now.getTime() - SPEED_WINDOW_MS)}
		order by a.finished_at desc
		limit ${SPEED_SAMPLE}
	`)) as unknown as { plies: number; seconds: number }[];
	const plies = rows.reduce((sum, r) => sum + Number(r.plies), 0);
	const seconds = rows.reduce((sum, r) => sum + Number(r.seconds), 0);
	return plies > 0 && seconds > 0
		? plies / seconds
		: DEFAULT_POSITIONS_PER_SECOND;
}

/** Whole minutes, at least 1 (`report.eta`). */
export function etaMinutes(positions: number, perSecond: number): number {
	return Math.max(1, Math.ceil(positions / perSecond / 60));
}

/**
 * Minutes left for every priority-0 Game of the Player that is queued or
 * running (`report.eta`). One engine process takes priority 0 at a time
 * (one 4-thread search uses the spare cores), so a queued Game waits for
 * the positions left in every running one and in every one claimed before
 * it, oldest first as the claim takes them.
 */
export async function etaFor(
	db: Db | Tx,
	playerId: string,
	now: Date,
): Promise<Record<string, number>> {
	const jobs = (await db.execute(sql`
		select j.target as game_id, j.status,
			coalesce(array_length(g.moves, 1), 0) + 1 as plies,
			a.plies_done,
			exists (
				select 1 from player_game pg
				where pg.player_id = ${playerId} and pg.game_id = j.target
			) as mine
		from engine_job j
		join analysis a on a.game_id = j.target
		join game g on g.id = j.target
		where j.kind = 'game' and j.priority = 0
			and j.status in ('queued', 'running')
			and a.state in ('queued', 'running')
		order by j.status = 'running' desc, j.created_at, j.id
	`)) as unknown as {
		game_id: string;
		status: "queued" | "running";
		plies: number;
		plies_done: number;
		mine: boolean;
	}[];
	if (!jobs.some((j) => j.mine)) return {};
	const speed = await engineSpeed(db, now);
	const eta: Record<string, number> = {};
	let ahead = 0;
	for (const job of jobs) {
		const left =
			job.status === "running"
				? Math.max(0, Number(job.plies) - Number(job.plies_done))
				: Number(job.plies);
		if (job.mine)
			eta[job.game_id] = etaMinutes(
				job.status === "running" ? left : ahead + left,
				speed,
			);
		ahead += left;
	}
	return eta;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `NOTIFY engine_claimed, <engine_job id>` (contract/sql/claim.sql): tell
 * the Players of a claimed `game` job's Game that it is being Analysed, so
 * the list turns Waiting into Analysing without the next poll (`list.live`).
 * `queryKeys.sync` comes with it, so their devices pull the new state.
 */
export async function publishGameClaimed(db: Db, jobId: string): Promise<void> {
	if (!UUID.test(jobId)) return;
	await db.transaction(async (tx) => {
		const rows = (await tx.execute(sql`
			select distinct pg.player_id
			from engine_job j
			join player_game pg on pg.game_id = j.target
			where j.id = ${jobId}::uuid and j.kind = 'game'
		`)) as unknown as { player_id: string }[];
		for (const { player_id } of rows)
			await realtime.publishInTx(tx, player_id, {
				type: "invalidate",
				keys: [queryKeys.checks],
				source: null,
			});
	});
}
