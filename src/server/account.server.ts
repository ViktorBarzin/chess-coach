/**
 * Skeleton stub: the owner of this file replaces it. The exports are the
 * shape other modules compile against.
 */
import type { JobDeps } from "#/server/jobs/queues.server";

/** Delete the Player's account: queue the `cleanup` job. */
export async function deleteAccount(
	_deps: JobDeps,
	_playerId: string,
): Promise<void> {
	throw new Error("not implemented");
}

/** The `cleanup` job: the Player's rows by cascade, then Games nobody links. */
export async function cleanupPlayer(
	_deps: JobDeps,
	_playerId: string,
): Promise<void> {
	throw new Error("not implemented");
}
