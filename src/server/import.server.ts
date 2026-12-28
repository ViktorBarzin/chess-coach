/**
 * Skeleton stub: the owner of this file replaces it. The exports are the
 * shape other modules compile against.
 */
import type { JobDeps } from "#/server/jobs/queues.server";

/** One `chesscom` check job: Backfill or new Games for every Player linking `username`. */
export async function checkAccount(
	_deps: JobDeps,
	_username: string,
): Promise<void> {
	throw new Error("not implemented");
}
