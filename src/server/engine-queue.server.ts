/**
 * Skeleton stub: the owner of this file replaces it. The exports are the
 * shape other modules compile against.
 */
import type { Db } from "#/server/db.server";

export type EnginePriority = 0 | 1 | 2 | 3 | 4;

/** Queue a Game for Analysis; a queued duplicate is ignored. */
export async function enqueueGame(
	_db: Db,
	_job: { gameId: string; playerId: string; priority: EnginePriority },
): Promise<void> {
	throw new Error("not implemented");
}
