/**
 * Skeleton stub: the owner of this file replaces it. The exports are the
 * shape other modules compile against.
 */
import type { Candidate } from "#/domain/types";
import type { MistakeView, WeaknessView } from "#/lib/views";
import type { Db } from "#/server/db.server";

export async function weaknessView(
	_db: Db,
	_playerId: string,
): Promise<WeaknessView> {
	throw new Error("not implemented");
}

export async function mistakesView(
	_db: Db,
	_playerId: string,
	_area: Candidate | null,
): Promise<MistakeView[]> {
	throw new Error("not implemented");
}
