/**
 * Skeleton stub: the owner of this file replaces it. The exports are the
 * shape other modules compile against.
 */
import type { BackfillView } from "#/lib/views";
import type { Db } from "#/server/db.server";

export async function backfillView(
	_db: Db,
	_playerId: string,
): Promise<BackfillView> {
	throw new Error("not implemented");
}
