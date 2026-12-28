import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { player } from "#/server/db/schema.server";
import { ensurePlayer, isActive, meView } from "#/server/player.server";
import {
	addPlayer,
	adminUrl,
	freshDb,
	type TestDb,
} from "#/server/player.server.testing";

const DAY = 24 * 60 * 60 * 1000;

test("import.active-cadence: active means opened the app in the last 7 days", () => {
	const now = new Date("2026-12-28T12:00:00Z");
	expect(isActive(new Date(now.getTime() - 7 * DAY + 1), now)).toBe(true);
	expect(isActive(new Date(now.getTime() - 7 * DAY), now)).toBe(false);
	expect(isActive(now, now)).toBe(true);
});

describe.skipIf(!adminUrl)("player.server", () => {
	let t: TestDb;
	beforeEach(async () => {
		t = await freshDb("player_test");
	});
	afterEach(() => t.drop());

	test("ensurePlayer creates once and stamps last_seen_at", async () => {
		const first = new Date("2026-12-01T00:00:00Z");
		const later = new Date("2026-12-05T00:00:00Z");
		await ensurePlayer(t.db, "p1", first);
		await ensurePlayer(t.db, "p1", later);
		const rows = await t.db.select().from(player);
		expect(rows).toEqual([{ id: "p1", createdAt: first, lastSeenAt: later }]);
	});

	test("meView: active account and set-aside accounts apart", async () => {
		await addPlayer(t.db, "p1", "alice", { setAside: ["oldalice"] });
		const me = await meView(t.db, "p1");
		expect(me.account?.username).toBe("alice");
		expect(me.setAside.map((a) => a.username)).toEqual(["oldalice"]);
		expect(me.settings.timeZone).toBe("UTC");
	});
});
