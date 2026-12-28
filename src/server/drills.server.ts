/**
 * The Player's Drills on the server: drill rows from ready Mistakes and from
 * first puzzle Answers, and the TrainingView the device builds today's
 * Session from (plan 002, "Drill identity"). Stub: the server owner fills it.
 */
import type { TrainingView } from "#/lib/views";
import type { Db, Tx } from "#/server/db.server";

export async function trainingView(
	_db: Db | Tx,
	_playerId: string,
	_now: Date,
): Promise<TrainingView> {
	throw new Error("002: not built yet");
}
