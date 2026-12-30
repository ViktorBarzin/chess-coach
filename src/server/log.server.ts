/**
 * The Player log (ADR 0002): one append-only `log_entry` table for every
 * change a Player can make offline. 001 writes kind `setting`; 002 adds
 * kind `answer` (answers.server.ts) and 003 its own kinds; 004 owns sync. An entry's id is made on the device, so a resend
 * is harmless, and the current value of a setting is the latest entry for
 * its key by `(made_at, id)`.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { NEW_LIMIT_DEFAULT } from "#/domain/training-types";
import { CANDIDATES, type Candidate } from "#/domain/types";
import { queryKeys } from "#/lib/query-keys";
import type { SettingsView } from "#/lib/views";
import { logEntry } from "#/server/db/schema.server";
import type { Db, Tx } from "#/server/db.server";
import { realtime } from "#/server/realtime.server";

export type SettingKey =
	| "focus_override"
	| "target_rating.blitz"
	| "target_rating.rapid"
	| "time_zone"
	| "new_limit"
	| "reminder_time"
	| "game_notifications";

const candidate = z.enum(CANDIDATES as [Candidate, ...Candidate[]]);
const targetRating = z.int().min(100).max(3500).nullable();
const timeZone = z.string().refine(isTimeZone, "not an IANA time zone");

/** The value each setting key accepts; null clears an optional setting. */
const settingValue: Record<SettingKey, z.ZodType> = {
	focus_override: candidate.nullable(),
	"target_rating.blitz": targetRating,
	"target_rating.rapid": targetRating,
	time_zone: timeZone,
	new_limit: z.int().min(1).max(50),
	reminder_time: z
		.string()
		.regex(/^([01]\d|2[0-3]):[0-5]\d$/, "not HH:MM")
		.nullable(),
	game_notifications: z.enum(["on", "off"]),
};

export function isTimeZone(zone: string): boolean {
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: zone });
		return true;
	} catch {
		return false;
	}
}

export interface SettingEntry {
	/** A uuid made on the device. */
	id: string;
	key: SettingKey;
	value: unknown;
	madeAt: Date;
	deviceId: string;
}

/**
 * Append one setting change. An invalid value throws and stores nothing; an
 * id already stored is ignored, so a resend changes nothing.
 */
export async function appendSetting(
	db: Db | Tx,
	playerId: string,
	entry: SettingEntry,
): Promise<void> {
	const value = settingValue[entry.key].parse(entry.value);
	const inserted = await db
		.insert(logEntry)
		.values({
			id: entry.id,
			playerId,
			kind: "setting",
			madeAt: entry.madeAt,
			deviceId: entry.deviceId,
			payload: { key: entry.key, value },
		})
		.onConflictDoNothing({ target: logEntry.id })
		.returning({ id: logEntry.id });
	if (inserted.length === 0) return;
	await realtime.publishInTx(db, playerId, {
		type: "invalidate",
		keys: [
			queryKeys.me,
			queryKeys.focus,
			queryKeys.progress,
			queryKeys.training,
			queryKeys.reminders,
		],
		source: null,
	});
}

/** The Player's current settings: the latest entry per key. */
export async function currentSettings(
	db: Db | Tx,
	playerId: string,
): Promise<SettingsView> {
	const key = sql<string>`${logEntry.payload}->>'key'`;
	const rows = await db
		.selectDistinctOn([key], {
			key,
			value: sql<unknown>`${logEntry.payload}->'value'`,
		})
		.from(logEntry)
		.where(and(eq(logEntry.playerId, playerId), eq(logEntry.kind, "setting")))
		.orderBy(key, desc(logEntry.madeAt), desc(logEntry.id));
	const latest = new Map(rows.map((r) => [r.key, r.value]));
	return {
		timeZone: (latest.get("time_zone") as string | undefined) ?? "UTC",
		focusOverride: (latest.get("focus_override") as Candidate | null) ?? null,
		targetRating: {
			blitz: (latest.get("target_rating.blitz") as number | null) ?? null,
			rapid: (latest.get("target_rating.rapid") as number | null) ?? null,
		},
		newLimit:
			(latest.get("new_limit") as number | undefined) ?? NEW_LIMIT_DEFAULT,
		reminderTime: (latest.get("reminder_time") as string | null) ?? null,
		gameNotifications: latest.get("game_notifications") !== "off",
	};
}

/** Whether the Player ever set `key`, even to a value since cleared. */
export async function hasSetting(
	db: Db | Tx,
	playerId: string,
	key: SettingKey,
): Promise<boolean> {
	const rows = await db
		.select({ id: logEntry.id })
		.from(logEntry)
		.where(
			and(
				eq(logEntry.playerId, playerId),
				eq(logEntry.kind, "setting"),
				sql`${logEntry.payload}->>'key' = ${key}`,
			),
		)
		.limit(1);
	return rows.length > 0;
}
