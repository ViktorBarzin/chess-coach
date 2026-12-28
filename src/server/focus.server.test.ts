import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

import type { Candidate } from "#/domain/types";
import { linkedAccount, weaknessWeek } from "#/server/db/schema.server";
import { focusView, runFocusWeekly } from "#/server/focus.server";
import { appendSetting } from "#/server/log.server";
import {
	addAnalysedGame,
	addPlayer,
	adminUrl,
	freshDb,
	recordingSend,
	type TestDb,
} from "#/server/player.server.testing";

const HOUR = 3_600_000;
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;

async function setZone(t: TestDb, playerId: string, zone: string) {
	await appendSetting(t.db, playerId, {
		id: uuid(),
		deviceId: "phone",
		key: "time_zone",
		value: zone,
		madeAt: new Date("2026-01-01T00:00:00Z"),
	});
}

async function override(
	t: TestDb,
	playerId: string,
	value: Candidate | null,
	madeAt: Date,
) {
	await appendSetting(t.db, playerId, {
		id: uuid(),
		deviceId: "phone",
		key: "focus_override",
		value,
		madeAt,
	});
}

/** `n` Analysed Games ending one hour apart before `end`, each with one Mistake. */
async function addGames(
	t: TestDb,
	playerId: string,
	username: string,
	n: number,
	end: Date,
	mistake: { loss: number; area: Candidate },
	prefix = "g",
) {
	for (let i = 0; i < n; i++) {
		await addAnalysedGame(t.db, playerId, username, {
			id: `${prefix}${i}`,
			endTime: new Date(end.getTime() - (i + 1) * HOUR),
			mistakes: [mistake],
		});
	}
}

function job(t: TestDb, now: Date) {
	return { db: t.db, send: recordingSend().send, now: () => now };
}

async function weekRows(t: TestDb, playerId: string, weekStart: string) {
	return t.db
		.select()
		.from(weaknessWeek)
		.where(
			and(
				eq(weaknessWeek.playerId, playerId),
				eq(weaknessWeek.weekStart, weekStart),
			),
		);
}

describe.skipIf(!adminUrl)("focus.server", () => {
	let t: TestDb;
	beforeEach(async () => {
		t = await freshDb("focus_test");
	});
	afterEach(() => t.drop());

	test.each([
		// UK clocks went forward on Sunday 2026-03-29: Monday 00:00 BST is 23:00 UTC.
		["Europe/London", "2026-03-30", "2026-03-29T23:00:00Z"],
		// US clocks went forward on Sunday 2026-03-08: Monday 00:00 PDT is 07:00 UTC.
		["America/Los_Angeles", "2026-03-09", "2026-03-09T07:00:00Z"],
	])("001 US5.1 focus.weekly-pick: at Monday 00:00 in %s (DST week) the costliest area becomes the Focus", async (zone, monday, mondayUtc) => {
		const start = new Date(mondayUtc);
		await addPlayer(t.db, "p1", "alice");
		await setZone(t, "p1", zone);
		// 12 Games before Monday: endgame costs the most.
		await addGames(t, "p1", "alice", 12, start, { loss: 20, area: "endgame" });
		// A Game after Monday 00:00 local is not in this week's window,
		// though it would make Rushed Moves the costliest.
		await addAnalysedGame(t.db, "p1", "alice", {
			id: "after",
			endTime: new Date(start.getTime() + 60_000),
			mistakes: [{ loss: 500, area: "rushed" }],
		});

		// One minute before Monday 00:00 local: last week; Monday not yet due.
		await runFocusWeekly(job(t, new Date(start.getTime() - 60_000)), {});
		expect(await weekRows(t, "p1", monday)).toHaveLength(0);

		await runFocusWeekly(job(t, start), {});
		const rows = await weekRows(t, "p1", monday);
		expect(rows).toHaveLength(6);
		expect(rows.filter((r) => r.picked).map((r) => r.candidate)).toEqual([
			"endgame",
		]);
		expect(rows.every((r) => r.games === 12)).toBe(true);
		expect(rows.find((r) => r.candidate === "endgame")?.cost).toBe(20);
		expect(rows[0]?.thresholds).toMatchObject({ winningLine: 80 });

		// The hourly run is idempotent: a second run changes nothing.
		await runFocusWeekly(job(t, new Date(start.getTime() + HOUR)), {});
		expect(await weekRows(t, "p1", monday)).toEqual(rows);

		const view = await focusView(t.db, "p1", start);
		expect(view.weekStart).toBe(monday);
		expect(view.auto).toBe("endgame");
	});

	test("001 US5.2 focus.explains: every candidate's cost side by side, the Focus the highest", async () => {
		const monday = new Date("2026-12-28T00:00:00Z");
		await addPlayer(t.db, "p1", "alice");
		await addGames(t, "p1", "alice", 10, monday, {
			loss: 30,
			area: "time_trouble",
		});
		await addGames(
			t,
			"p1",
			"alice",
			5,
			monday,
			{ loss: 20, area: "opening" },
			"o",
		);

		await runFocusWeekly(job(t, monday), {});
		const view = await focusView(t.db, "p1", monday);
		expect(view.state).toBe("picked");
		expect(view.auto).toBe("time_trouble");
		expect(view.effective).toBe("time_trouble");
		expect(view.costs).toHaveLength(6);
		expect(view.costs[0]).toEqual({ candidate: "time_trouble", cost: 20 });
		expect(view.costs[1]?.candidate).toBe("opening");
		expect(view.costs[1]?.cost).toBeCloseTo(100 / 15, 5);
		for (const c of view.costs) {
			expect(c.cost).toBeLessThanOrEqual(view.costs[0]?.cost ?? 0);
		}
		expect(view.games).toBe(15);
		expect(view.needed).toBe(0);
	});

	test("001 US5.3 focus.override: the Player's choice stays across weeks until they switch back to automatic", async () => {
		const week1 = new Date("2026-12-21T00:00:00Z");
		const week2 = new Date("2026-12-28T00:00:00Z");
		await addPlayer(t.db, "p1", "alice");
		await addGames(t, "p1", "alice", 10, week1, { loss: 20, area: "endgame" });
		await runFocusWeekly(job(t, week1), {});

		await override(t, "p1", "rushed", new Date("2026-12-22T09:00:00Z"));
		let view = await focusView(t.db, "p1", new Date("2026-12-22T10:00:00Z"));
		expect(view.auto).toBe("endgame");
		expect(view.override).toBe("rushed");
		expect(view.effective).toBe("rushed");

		// The next week starts; the automatic pick changes, the override stays.
		await addGames(
			t,
			"p1",
			"alice",
			30,
			week2,
			{ loss: 40, area: "middlegame" },
			"m",
		);
		await runFocusWeekly(job(t, week2), {});
		view = await focusView(t.db, "p1", week2);
		expect(view.auto).toBe("middlegame");
		expect(view.effective).toBe("rushed");

		// Back to automatic.
		await override(t, "p1", null, new Date("2026-12-29T09:00:00Z"));
		view = await focusView(t.db, "p1", new Date("2026-12-29T10:00:00Z"));
		expect(view.override).toBeNull();
		expect(view.effective).toBe("middlegame");
	});

	test("001 US5.4 focus.too-few-games: fewer than 10 Analysed Games picks no Focus and says how many more", async () => {
		const monday = new Date("2026-12-28T00:00:00Z");
		await addPlayer(t.db, "p1", "alice");
		await addGames(t, "p1", "alice", 7, monday, { loss: 20, area: "endgame" });

		await runFocusWeekly(job(t, monday), {});
		const rows = await weekRows(t, "p1", "2026-12-28");
		expect(rows).toHaveLength(6);
		expect(rows.some((r) => r.picked)).toBe(false);

		let view = await focusView(t.db, "p1", monday);
		expect(view.state).toBe("too_few");
		expect(view.auto).toBeNull();
		expect(view.effective).toBeNull();
		expect(view.games).toBe(7);
		expect(view.needed).toBe(3);

		// The shortfall is live: two more Analysed Games during the week.
		await addGames(
			t,
			"p1",
			"alice",
			2,
			new Date("2026-12-29T12:00:00Z"),
			{
				loss: 10,
				area: "opening",
			},
			"late",
		);
		view = await focusView(t.db, "p1", new Date("2026-12-29T12:00:00Z"));
		expect(view.state).toBe("too_few");
		expect(view.needed).toBe(1);
	});

	test("a Player with no Linked Account or no weeks yet gets no Focus", async () => {
		await addPlayer(t.db, "p1", null);
		const now = new Date("2026-12-28T00:00:00Z");
		await runFocusWeekly(job(t, now), {});
		expect(await weekRows(t, "p1", "2026-12-28")).toHaveLength(0);
		const view = await focusView(t.db, "p1", now);
		expect(view).toMatchObject({
			state: "too_few",
			weekStart: null,
			auto: null,
			effective: null,
			games: 0,
			needed: 10,
		});
	});

	test("backfillDone replaces a too-few week once the Backfill has enough Games", async () => {
		const monday = new Date("2026-12-28T00:00:00Z");
		await addPlayer(t.db, "p1", "alice");
		// Linked on Monday: the hourly run finds nothing analysed yet.
		await runFocusWeekly(job(t, new Date("2026-12-28T10:00:00Z")), {});
		expect((await weekRows(t, "p1", "2026-12-28")).some((r) => r.picked)).toBe(
			false,
		);

		// The Backfill ends on Tuesday with 12 Games from before Monday.
		await addGames(t, "p1", "alice", 12, monday, { loss: 20, area: "opening" });
		await runFocusWeekly(job(t, new Date("2026-12-29T10:00:00Z")), {
			playerId: "p1",
			backfillDone: true,
		});
		const rows = await weekRows(t, "p1", "2026-12-28");
		expect(rows).toHaveLength(6);
		expect(rows.filter((r) => r.picked).map((r) => r.candidate)).toEqual([
			"opening",
		]);
	});

	test("a link before any Analysis stores no zero week, and clears the old account's weeks", async () => {
		const monday = new Date("2026-12-28T00:00:00Z");
		await addPlayer(t.db, "p1", "alice");
		await addGames(t, "p1", "alice", 12, monday, { loss: 20, area: "opening" });
		await runFocusWeekly(job(t, monday), {});
		expect(await weekRows(t, "p1", "2026-12-28")).toHaveLength(6);

		// The Player links a new account: nothing of it is analysed yet.
		await t.db.execute(
			sql`update linked_account set active = false, set_aside_at = now() where player_id = 'p1'`,
		);
		await t.db.insert(linkedAccount).values({
			playerId: "p1",
			username: "bob",
			active: true,
			backfillState: "running",
		});
		await runFocusWeekly(job(t, new Date("2026-12-28T10:00:00Z")), {
			playerId: "p1",
			backfillDone: true,
		});
		const rows = await t.db
			.select()
			.from(weaknessWeek)
			.where(eq(weaknessWeek.playerId, "p1"));
		expect(rows).toHaveLength(0);
		const view = await focusView(t.db, "p1", new Date("2026-12-28T10:00:00Z"));
		expect(view.costs).toEqual([]);

		// The hourly run writes no zero week either.
		await runFocusWeekly(job(t, new Date("2026-12-28T11:00:00Z")), {});
		expect(await weekRows(t, "p1", "2026-12-28")).toHaveLength(0);
	});

	test("weakness.thresholds-config: each week's costs record the threshold settings in force", async () => {
		const monday = new Date("2026-12-28T00:00:00Z");
		await addPlayer(t.db, "p1", "alice");
		await addGames(t, "p1", "alice", 10, monday, { loss: 30, area: "rushed" });
		await t.db.execute(sql`
			update app_setting set value = '{"blitz":3,"rapid":8}' where key = 'weakness.rushed_s';
			update app_setting set value = '0.15' where key = 'weakness.time_trouble_share';
			update app_setting set value = '75' where key = 'weakness.winning_line'
		`);
		await runFocusWeekly(job(t, monday), {});
		const rows = await weekRows(t, "p1", "2026-12-28");
		expect(rows).toHaveLength(6);
		for (const row of rows)
			expect(row.thresholds).toEqual({
				rushedS: { blitz: 3, rapid: 8 },
				timeTroubleShare: 0.15,
				winningLine: 75,
			});
		const types = await t.db.execute<{ type: string }>(
			sql`select distinct jsonb_typeof(thresholds) as type from weakness_week`,
		);
		expect([...types]).toEqual([{ type: "object" }]);
	});
});
