import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

import { logEntry } from "#/server/db/schema.server";
import {
	appendSetting,
	currentSettings,
	hasSetting,
} from "#/server/log.server";
import {
	addPlayer,
	adminUrl,
	freshDb,
	type TestDb,
} from "#/server/player.server.testing";

const ID = (n: number) =>
	`00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = (iso: string) => new Date(iso);

describe.skipIf(!adminUrl)("log.server", () => {
	let t: TestDb;
	beforeEach(async () => {
		t = await freshDb("log_test");
		await addPlayer(t.db, "p1", "alice");
		await addPlayer(t.db, "p2", "bob");
	});
	afterEach(() => t.drop());

	test("payload is a jsonb object SQL readers can open, and hasSetting sees it", async () => {
		expect(await hasSetting(t.db, "p1", "time_zone")).toBe(false);
		await appendSetting(t.db, "p1", {
			id: ID(1),
			deviceId: "phone",
			key: "time_zone",
			value: "Europe/London",
			madeAt: at("2026-12-01T00:00:00Z"),
		});
		const [row] = await t.db.execute<{ type: string; key: string }>(
			sql`select jsonb_typeof(payload) as type, payload->>'key' as key from log_entry`,
		);
		expect(row).toEqual({ type: "object", key: "time_zone" });
		expect(await hasSetting(t.db, "p1", "time_zone")).toBe(true);
		expect(await hasSetting(t.db, "p2", "time_zone")).toBe(false);
	});

	test("defaults: UTC, automatic Focus, no targets, 10 new, reminders off, Game notifications on", async () => {
		expect(await currentSettings(t.db, "p1")).toEqual({
			timeZone: "UTC",
			focusOverride: null,
			targetRating: { blitz: null, rapid: null },
			newLimit: 10,
			reminderTime: null,
			gameNotifications: true,
		});
	});

	test("005 push.switch push.default-on: Game notifications are on until turned off, and take only on or off", async () => {
		await appendSetting(t.db, "p1", {
			id: ID(1),
			deviceId: "phone",
			key: "game_notifications",
			value: "off",
			madeAt: at("2026-12-01T10:00:00Z"),
		});
		expect((await currentSettings(t.db, "p1")).gameNotifications).toBe(false);
		await appendSetting(t.db, "p1", {
			id: ID(2),
			deviceId: "phone",
			key: "game_notifications",
			value: "on",
			madeAt: at("2026-12-02T10:00:00Z"),
		});
		expect((await currentSettings(t.db, "p1")).gameNotifications).toBe(true);
		await expect(
			appendSetting(t.db, "p1", {
				id: ID(3),
				deviceId: "phone",
				key: "game_notifications",
				value: true,
				madeAt: at("2026-12-03T10:00:00Z"),
			}),
		).rejects.toThrow();
	});

	test("settings latest-wins by made_at, then id, whatever the arrival order", async () => {
		const base = { deviceId: "phone" };
		// Arrives first but was made later: it wins.
		await appendSetting(t.db, "p1", {
			...base,
			id: ID(1),
			key: "target_rating.blitz",
			value: 2000,
			madeAt: at("2026-12-02T10:00:00Z"),
		});
		await appendSetting(t.db, "p1", {
			...base,
			id: ID(2),
			key: "target_rating.blitz",
			value: 1800,
			madeAt: at("2026-12-01T10:00:00Z"),
		});
		// Same made_at: the larger id wins.
		await appendSetting(t.db, "p1", {
			...base,
			id: ID(4),
			key: "focus_override",
			value: "endgame",
			madeAt: at("2026-12-01T10:00:00Z"),
		});
		await appendSetting(t.db, "p1", {
			...base,
			id: ID(3),
			key: "focus_override",
			value: "opening",
			madeAt: at("2026-12-01T10:00:00Z"),
		});
		await appendSetting(t.db, "p1", {
			...base,
			id: ID(5),
			key: "time_zone",
			value: "Europe/London",
			madeAt: at("2026-12-01T10:00:00Z"),
		});
		// Another Player's settings never leak (access.own-data).
		await appendSetting(t.db, "p2", {
			...base,
			id: ID(6),
			key: "target_rating.rapid",
			value: 1700,
			madeAt: at("2026-12-03T10:00:00Z"),
		});

		expect(await currentSettings(t.db, "p1")).toEqual({
			timeZone: "Europe/London",
			focusOverride: "endgame",
			targetRating: { blitz: 2000, rapid: null },
			newLimit: 10,
			reminderTime: null,
			gameNotifications: true,
		});
	});

	test("clearing a setting: a later null wins", async () => {
		await appendSetting(t.db, "p1", {
			id: ID(1),
			deviceId: "phone",
			key: "focus_override",
			value: "rushed",
			madeAt: at("2026-12-01T10:00:00Z"),
		});
		await appendSetting(t.db, "p1", {
			id: ID(2),
			deviceId: "phone",
			key: "focus_override",
			value: null,
			madeAt: at("2026-12-02T10:00:00Z"),
		});
		expect((await currentSettings(t.db, "p1")).focusOverride).toBeNull();
	});

	test("new limit and reminder time: set, then reminders off", async () => {
		const base = { deviceId: "phone" };
		await appendSetting(t.db, "p1", {
			...base,
			id: ID(1),
			key: "new_limit",
			value: 25,
			madeAt: at("2026-12-01T10:00:00Z"),
		});
		await appendSetting(t.db, "p1", {
			...base,
			id: ID(2),
			key: "reminder_time",
			value: "19:00",
			madeAt: at("2026-12-01T10:00:00Z"),
		});
		expect(await currentSettings(t.db, "p1")).toMatchObject({
			newLimit: 25,
			reminderTime: "19:00",
		});
		await appendSetting(t.db, "p1", {
			...base,
			id: ID(3),
			key: "reminder_time",
			value: null,
			madeAt: at("2026-12-02T10:00:00Z"),
		});
		expect((await currentSettings(t.db, "p1")).reminderTime).toBeNull();
	});

	test("resend-is-harmless: the same entry twice is stored once", async () => {
		const entry = {
			id: ID(1),
			deviceId: "phone",
			key: "target_rating.rapid" as const,
			value: 1900,
			madeAt: at("2026-12-01T10:00:00Z"),
		};
		await appendSetting(t.db, "p1", entry);
		await appendSetting(t.db, "p1", entry);
		const rows = await t.db
			.select()
			.from(logEntry)
			.where(eq(logEntry.playerId, "p1"));
		expect(rows).toHaveLength(1);
		expect(rows[0]?.kind).toBe("setting");
		expect(rows[0]?.payload).toEqual({
			key: "target_rating.rapid",
			value: 1900,
		});
	});

	test.each([
		["focus_override", "openings"],
		["focus_override", 3],
		["target_rating.blitz", 99],
		["target_rating.blitz", 3501],
		["target_rating.rapid", 1500.5],
		["target_rating.rapid", "1500"],
		["time_zone", "Mars/Olympus"],
		["time_zone", null],
		["new_limit", 0],
		["new_limit", 51],
		["new_limit", 2.5],
		["reminder_time", "24:00"],
		["reminder_time", "7:00"],
		["reminder_time", "19:60"],
	] as const)("rejects %s = %p and stores nothing", async (key, value) => {
		await expect(
			appendSetting(t.db, "p1", {
				id: ID(9),
				deviceId: "phone",
				key,
				value,
				madeAt: at("2026-12-01T10:00:00Z"),
			}),
		).rejects.toThrow();
		expect(await t.db.select().from(logEntry)).toHaveLength(0);
	});
});
