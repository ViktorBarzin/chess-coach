/**
 * The Player record: created at first sign-in, `last_seen_at` stamped on
 * every visit. A Player is active when they opened the app in the last 7
 * days (`import.active-cadence`).
 */
import { asc, eq } from "drizzle-orm";

import type { MeView } from "#/lib/views";
import { linkedAccount, player } from "#/server/db/schema.server";
import type { Db } from "#/server/db.server";
import { currentSettings } from "#/server/log.server";

/** A Player who opened the app this recently is active (`import.active-cadence`). */
export const ACTIVE_MS = 7 * 24 * 60 * 60 * 1000;

/** Create the Player if new and stamp `last_seen_at = now`. */
export async function ensurePlayer(
	db: Db,
	playerId: string,
	now: Date,
): Promise<void> {
	await db
		.insert(player)
		.values({ id: playerId, createdAt: now, lastSeenAt: now })
		.onConflictDoUpdate({ target: player.id, set: { lastSeenAt: now } });
}

/** Opened the app in the last 7 days. */
export function isActive(lastSeenAt: Date, now: Date): boolean {
	return now.getTime() - lastSeenAt.getTime() < ACTIVE_MS;
}

/** The Player's Linked Account, set-aside accounts and settings. */
export async function meView(db: Db, playerId: string): Promise<MeView> {
	const accounts = await db
		.select()
		.from(linkedAccount)
		.where(eq(linkedAccount.playerId, playerId))
		.orderBy(asc(linkedAccount.linkedAt));
	const active = accounts.find((a) => a.active);
	return {
		playerId,
		account: active
			? {
					username: active.username,
					linkedAt: active.linkedAt.toISOString(),
					lastCheckAt: active.lastCheckAt?.toISOString() ?? null,
					backfillState: active.backfillState,
				}
			: null,
		setAside: accounts
			.filter((a) => !a.active)
			.map((a) => ({
				username: a.username,
				setAsideAt: (a.setAsideAt ?? a.linkedAt).toISOString(),
			})),
		settings: await currentSettings(db, playerId),
	};
}
