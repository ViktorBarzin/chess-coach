/**
 * Skeleton stub: the owner of this file replaces it. The exports are the
 * shape other modules compile against.
 */
import type { SettingsView } from "#/lib/views";
import type { Db } from "#/server/db.server";

export interface SettingEntry {
	id: string;
	deviceId: string;
	madeAt: Date;
	key:
		| "focus_override"
		| "target_rating.blitz"
		| "target_rating.rapid"
		| "time_zone";
	value: unknown;
}

export async function appendSetting(
	_db: Db,
	_playerId: string,
	_entry: SettingEntry,
): Promise<void> {
	throw new Error("not implemented");
}

export async function currentSettings(
	_db: Db,
	_playerId: string,
): Promise<SettingsView> {
	throw new Error("not implemented");
}
