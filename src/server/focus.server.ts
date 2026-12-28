/**
 * The weekly Focus (`focus.*`) and the per-week cost history Progress reads
 * (`progress.area-history`).
 *
 * A `weakness_week` row for week W holds a candidate's cost over the last
 * 100 Analysed Games that ended before W's Monday 00:00 in the Player's time
 * zone, which is the end of the week before. The hourly `focus-weekly` job
 * writes the six rows of the current week once, picking the Focus. When a
 * Backfill ends it rebuilds every week the Backfill spans, so Progress has
 * history at once and the Focus reflects the account the Player trains on.
 */
import { and, desc, eq, lte } from "drizzle-orm";

import { CANDIDATES, type Candidate, type Thresholds } from "#/domain/types";
import { areaCosts, FOCUS_MIN_GAMES, pickFocus } from "#/domain/weakness";
import { type WeekStart, weekStart } from "#/domain/week";
import { queryKeys } from "#/lib/query-keys";
import type { FocusView } from "#/lib/views";
import { thresholds } from "#/server/app-settings.server";
import { linkedAccount, weaknessWeek } from "#/server/db/schema.server";
import type { Db, Tx } from "#/server/db.server";
import type { JobDeps, JobPayloads } from "#/server/jobs/queues.server";
import { currentSettings } from "#/server/log.server";
import { realtime } from "#/server/realtime.server";
import {
	type AnalysedGames,
	analysedGames,
	analysedWindow,
	WINDOW_GAMES,
} from "#/server/weakness.server";

const DAY_MS = 86_400_000;
/** Every analysed Game of an account; a Backfill is 300 plus new Games. */
const ALL_GAMES = 1_000_000;

/** The `focus-weekly` job: hourly for every Player, or one Player after a Backfill. */
export async function runFocusWeekly(
	deps: JobDeps,
	data: JobPayloads["focus-weekly"],
): Promise<void> {
	const { db } = deps;
	const now = deps.now();
	const players = await db
		.select({ playerId: linkedAccount.playerId })
		.from(linkedAccount)
		.where(
			and(
				eq(linkedAccount.active, true),
				data.playerId ? eq(linkedAccount.playerId, data.playerId) : undefined,
			),
		);
	if (players.length === 0) return;
	const used = await thresholds(db);
	for (const { playerId } of players) {
		const { timeZone } = await currentSettings(db, playerId);
		const week = weekStart(now, timeZone);
		if (data.backfillDone) {
			await rebuildWeeks(db, playerId, timeZone, week, used);
		} else {
			await fillWeek(db, playerId, week, used);
		}
	}
}

/** The current week's six rows and its pick, unless they exist already. */
async function fillWeek(
	db: Db,
	playerId: string,
	week: WeekStart,
	used: Thresholds,
): Promise<void> {
	const [existing] = await db
		.select({ candidate: weaknessWeek.candidate })
		.from(weaknessWeek)
		.where(
			and(
				eq(weaknessWeek.playerId, playerId),
				eq(weaknessWeek.weekStart, week.date),
			),
		)
		.limit(1);
	if (existing) return;
	const window = await analysedWindow(db, playerId, week.instant);
	await db.transaction(async (tx) => {
		if (await insertWeek(tx, playerId, week.date, window, used, true)) {
			await weeksChanged(tx, playerId);
		}
	});
}

/** Tell the Player's open pages that read `weakness_week` to refetch. */
async function weeksChanged(tx: Tx, playerId: string): Promise<void> {
	await realtime.publishInTx(tx, playerId, {
		type: "invalidate",
		keys: [queryKeys.focus, queryKeys.progress, queryKeys.training],
		source: null,
	});
}

/**
 * Replace every week from the one after the oldest analysed Game to the
 * current week. Past weeks are history only (picked false); the current week
 * gets its pick.
 */
async function rebuildWeeks(
	db: Db,
	playerId: string,
	timeZone: string,
	current: WeekStart,
	used: Thresholds,
): Promise<void> {
	await db.transaction(async (tx) => {
		const all = await analysedGames(tx, playerId, current.instant, ALL_GAMES);
		await tx.delete(weaknessWeek).where(eq(weaknessWeek.playerId, playerId));
		const oldest = all.games.at(-1);
		const weeks: WeekStart[] = [];
		if (oldest) {
			let week = nextWeek(weekStart(oldest.endTime, timeZone), timeZone);
			while (week.instant < current.instant) {
				weeks.push(week);
				week = nextWeek(week, timeZone);
			}
		}
		for (const week of weeks) {
			await insertWeek(
				tx,
				playerId,
				week.date,
				windowBefore(all, week.instant),
				used,
				false,
			);
		}
		await insertWeek(
			tx,
			playerId,
			current.date,
			windowBefore(all, current.instant),
			used,
			true,
		);
		await weeksChanged(tx, playerId);
	});
}

/** The Monday after `week`, in the same zone; 8 days on is safely inside it. */
function nextWeek(week: WeekStart, timeZone: string): WeekStart {
	return weekStart(new Date(week.instant.getTime() + 8 * DAY_MS), timeZone);
}

/** The last 100 of `all` (newest first) that ended before `before`. */
function windowBefore(all: AnalysedGames, before: Date) {
	const games = all.games
		.filter((g) => g.endTime < before)
		.slice(0, WINDOW_GAMES);
	const ids = new Set(games.map((g) => g.gameId));
	return {
		games: games.map(({ gameId, flag }) => ({ gameId, flag })),
		mistakes: all.mistakes.filter((m) => ids.has(m.gameId)),
	};
}

/**
 * Write a week's six rows, unless its window has no Analysed Games: a week
 * of zero costs would hide the live costs during a Backfill (`focus.explains`).
 */
async function insertWeek(
	db: Db | Tx,
	playerId: string,
	date: string,
	window: Parameters<typeof areaCosts>[0],
	used: Thresholds,
	pick: boolean,
): Promise<boolean> {
	const games = window.games.length;
	if (games === 0) return false;
	const costs = areaCosts(window);
	const focus = pick ? pickFocus(costs, games) : null;
	const picked: Candidate | null =
		focus?.kind === "picked" ? focus.candidate : null;
	const inserted = await db
		.insert(weaknessWeek)
		.values(
			CANDIDATES.map((candidate) => ({
				playerId,
				weekStart: date,
				candidate,
				cost: costs[candidate],
				games,
				thresholds: used,
				picked: candidate === picked,
			})),
		)
		.onConflictDoNothing()
		.returning({ candidate: weaknessWeek.candidate });
	return inserted.length > 0;
}

/**
 * This week's Focus: the automatic pick, the Player's override and the one
 * in force. Costs come from the stored week; `games` and `needed` are live,
 * so a Player short of Games sees the current shortfall.
 */
export async function focusView(
	db: Db | Tx,
	playerId: string,
	now: Date,
): Promise<FocusView> {
	const settings = await currentSettings(db, playerId);
	const today = weekStart(now, settings.timeZone);
	// The latest stored week up to this one: the job may not have run yet.
	const [latest] = await db
		.select({ weekStart: weaknessWeek.weekStart })
		.from(weaknessWeek)
		.where(
			and(
				eq(weaknessWeek.playerId, playerId),
				lte(weaknessWeek.weekStart, today.date),
			),
		)
		.orderBy(desc(weaknessWeek.weekStart))
		.limit(1);
	const rows = latest
		? await db
				.select()
				.from(weaknessWeek)
				.where(
					and(
						eq(weaknessWeek.playerId, playerId),
						eq(weaknessWeek.weekStart, latest.weekStart),
					),
				)
		: [];
	const auto = rows.find((r) => r.picked)?.candidate ?? null;
	const order = (c: Candidate) => CANDIDATES.indexOf(c);
	const costs = rows
		.map((r) => ({ candidate: r.candidate, cost: r.cost }))
		.sort((a, b) => b.cost - a.cost || order(a.candidate) - order(b.candidate));
	const games = (await analysedWindow(db, playerId, now)).games.length;
	const override = settings.focusOverride;
	return {
		state: auto ? "picked" : "too_few",
		weekStart: latest?.weekStart ?? null,
		costs,
		auto,
		override,
		effective: override ?? auto,
		games,
		needed: Math.max(0, FOCUS_MIN_GAMES - games),
	};
}
