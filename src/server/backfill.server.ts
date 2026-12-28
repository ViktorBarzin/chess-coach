/**
 * Backfill progress for the Player (`backfill.progress-visible`, US2.2,
 * US2.5): Games imported and Analysed out of the Backfill total, an
 * estimate of the time left, and whether chess.com imports are delayed
 * (`import.backs-off`).
 */
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";

import type { BackfillView } from "#/lib/views";
import {
	analysis,
	importStatus,
	linkedAccount,
	playerGame,
} from "#/server/db/schema.server";
import type { Db } from "#/server/db.server";

/** With no recent Analyses to measure: about 50 s per Game on each of 4 engine processes. */
export const FALLBACK_SECONDS_PER_GAME = 50 / 4;
/** The engine's pace is the mean gap between the last this-many finished Analyses. */
const PACE_SAMPLE = 20;

/** Mean seconds between the last 20 finished Analyses of any Game, or null with fewer than 2. */
async function secondsPerGame(db: Db): Promise<number | null> {
	const rows = await db
		.select({ finishedAt: analysis.finishedAt })
		.from(analysis)
		.where(isNotNull(analysis.finishedAt))
		.orderBy(desc(analysis.finishedAt))
		.limit(PACE_SAMPLE);
	const times = rows
		.map((r) => r.finishedAt?.getTime())
		.filter((t): t is number => t !== undefined);
	if (times.length < 2) return null;
	const span = ((times[0] ?? 0) - (times[times.length - 1] ?? 0)) / 1000;
	return span > 0 ? span / (times.length - 1) : null;
}

export async function backfillProgress(
	db: Db,
	playerId: string,
	now: Date,
): Promise<BackfillView> {
	const [status] = await db
		.select({ delayedUntil: importStatus.delayedUntil })
		.from(importStatus);
	const delayedUntil =
		status?.delayedUntil && status.delayedUntil > now
			? status.delayedUntil.toISOString()
			: null;
	const [account] = await db
		.select()
		.from(linkedAccount)
		.where(
			and(eq(linkedAccount.playerId, playerId), eq(linkedAccount.active, true)),
		);
	if (!account)
		return {
			state: "none",
			total: null,
			imported: 0,
			analysed: 0,
			failed: 0,
			etaSeconds: null,
			delayedUntil,
			noGames: false,
		};

	const [counts] = await db
		.select({
			imported: sql<number>`count(*)::int`,
			analysed: sql<number>`count(*) filter (where ${analysis.state} = 'done')::int`,
			failed: sql<number>`count(*) filter (where ${analysis.state} = 'failed')::int`,
		})
		.from(playerGame)
		.leftJoin(analysis, eq(analysis.gameId, playerGame.gameId))
		.where(
			and(
				eq(playerGame.playerId, playerId),
				eq(playerGame.username, account.username),
				eq(playerGame.source, "backfill"),
			),
		);
	const imported = counts?.imported ?? 0;
	const analysed = counts?.analysed ?? 0;
	const failed = counts?.failed ?? 0;
	const total = account.backfillTotal;

	let etaSeconds: number | null = null;
	if (total !== null && account.backfillState === "running") {
		const remaining = Math.max(0, total - analysed - failed);
		const pace = (await secondsPerGame(db)) ?? FALLBACK_SECONDS_PER_GAME;
		etaSeconds = Math.round(remaining * pace);
	} else if (account.backfillState === "done") etaSeconds = 0;

	return {
		state: account.backfillState,
		total,
		imported,
		analysed,
		failed,
		etaSeconds,
		delayedUntil,
		noGames: account.backfillState === "done" && total === 0,
	};
}
