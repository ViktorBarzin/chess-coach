/**
 * Skeleton stub: the owner of this file replaces it. The exports are the
 * shape other modules compile against.
 */
import type { LinkResultView } from "#/lib/views";
import type { JobDeps } from "#/server/jobs/queues.server";

/** Link, switch to or switch back to a chess.com account. */
export async function linkAccount(
	_deps: JobDeps,
	_playerId: string,
	_username: string,
): Promise<LinkResultView> {
	throw new Error("not implemented");
}
