/**
 * Skeleton stub: the owner of this file replaces it. The exports are the
 * shape other modules compile against.
 */
import type { JobDeps } from "#/server/jobs/queues.server";

/** Turn finished evaluations into Mistakes and `moves` jobs; returns the Games derived. */
export async function deriveFinished(_deps: JobDeps): Promise<number> {
	throw new Error("not implemented");
}
