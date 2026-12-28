/**
 * Skeleton stub: the owner of this file replaces it. The exports are the
 * shape other modules compile against.
 */
import type { MeView } from "#/lib/views";
import type { Db } from "#/server/db.server";

/** Create the Player at first sign-in and stamp `last_seen_at`. */
export async function touchPlayer(_db: Db, _playerId: string): Promise<void> {
	throw new Error("not implemented");
}

export async function meView(_db: Db, _playerId: string): Promise<MeView> {
	throw new Error("not implemented");
}
