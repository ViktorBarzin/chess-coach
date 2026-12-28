/**
 * Skeleton stub: the owner of this file replaces it. The exports are the
 * shape other modules compile against.
 */
import type { Thresholds } from "#/domain/types";
import type { Db } from "#/server/db.server";

export async function thresholds(_db: Db): Promise<Thresholds> {
	throw new Error("not implemented");
}
