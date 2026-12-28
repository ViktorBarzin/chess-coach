/**
 * Skeleton stub: the owner of this file replaces it. The exports are the
 * shape other modules compile against.
 */
import type { ProgressView } from "#/lib/views";
import type { Db } from "#/server/db.server";

export async function progressView(
	_db: Db,
	_playerId: string,
): Promise<ProgressView> {
	throw new Error("not implemented");
}
