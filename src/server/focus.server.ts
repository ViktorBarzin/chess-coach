/**
 * Skeleton stub: the owner of this file replaces it. The exports are the
 * shape other modules compile against.
 */
import type { FocusView } from "#/lib/views";
import type { Db } from "#/server/db.server";
import type { JobDeps, JobPayloads } from "#/server/jobs/queues.server";

export async function focusView(
	_db: Db,
	_playerId: string,
): Promise<FocusView> {
	throw new Error("not implemented");
}

/** The `focus-weekly` job. */
export async function runFocusWeekly(
	_deps: JobDeps,
	_payload: JobPayloads["focus-weekly"],
): Promise<void> {
	throw new Error("not implemented");
}
