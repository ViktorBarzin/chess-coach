import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { runFocusWeekly } from "#/server/focus.server";
import { appendSetting } from "#/server/log.server";
import {
	addAnalysedGame,
	addPlayer,
	adminUrl,
	freshDb,
	recordingSend,
	type TestDb,
} from "#/server/player.server.testing";
import { progressView } from "#/server/progress.server";

const at = (iso: string) => new Date(iso);

describe.skipIf(!adminUrl)("progress.server", () => {
	let t: TestDb;
	beforeEach(async () => {
		t = await freshDb("progress_test");
	});
	afterEach(() => t.drop());

	test("001 US6.1 progress.rating-history: the Player's own rating after each Game, per time class, oldest first", async () => {
		await addPlayer(t.db, "p1", "alice", { setAside: ["oldalice"] });
		await addPlayer(t.db, "p2", "bob");
		await addAnalysedGame(t.db, "p1", "alice", {
			id: "b2",
			endTime: at("2026-12-02T10:00:00Z"),
			colour: "black",
			rating: 1510,
		});
		await addAnalysedGame(t.db, "p1", "alice", {
			id: "b1",
			endTime: at("2026-12-01T10:00:00Z"),
			rating: 1500,
		});
		await addAnalysedGame(t.db, "p1", "alice", {
			id: "r1",
			endTime: at("2026-12-01T12:00:00Z"),
			timeClass: "rapid",
			rating: 1700,
			// Imported, not yet analysed: still a rating point.
			analysis: "queued",
		});
		await addAnalysedGame(t.db, "p1", "oldalice", {
			id: "old",
			endTime: at("2026-12-03T10:00:00Z"),
			rating: 900,
		});
		await addAnalysedGame(t.db, "p2", "bob", {
			id: "bob",
			endTime: at("2026-12-03T10:00:00Z"),
			rating: 2200,
		});

		const view = await progressView(t.db, "p1");
		expect(view.ratings).toEqual([
			{
				timeClass: "blitz",
				points: [
					{ at: "2026-12-01T10:00:00.000Z", rating: 1500, gameId: "b1" },
					{ at: "2026-12-02T10:00:00.000Z", rating: 1510, gameId: "b2" },
				],
			},
			{
				timeClass: "rapid",
				points: [
					{ at: "2026-12-01T12:00:00.000Z", rating: 1700, gameId: "r1" },
				],
			},
		]);
	});

	test("001 US6.2 progress.area-history: each candidate's cost per week once the Backfill ends", async () => {
		await addPlayer(t.db, "p1", "alice");
		// Three weeks of Games: Mon 7, 14 and 21 December 2026 (UTC).
		await addAnalysedGame(t.db, "p1", "alice", {
			id: "w1",
			endTime: at("2026-12-08T10:00:00Z"),
			mistakes: [{ loss: 30, area: "opening" }],
		});
		await addAnalysedGame(t.db, "p1", "alice", {
			id: "w2",
			endTime: at("2026-12-15T10:00:00Z"),
			mistakes: [{ loss: 10, area: "endgame" }],
		});
		await addAnalysedGame(t.db, "p1", "alice", {
			id: "w3",
			endTime: at("2026-12-22T10:00:00Z"),
			mistakes: [{ loss: 20, area: "endgame" }],
		});

		await runFocusWeekly(
			{
				db: t.db,
				send: recordingSend().send,
				now: () => at("2026-12-29T10:00:00Z"),
			},
			{ playerId: "p1", backfillDone: true },
		);

		const view = await progressView(t.db, "p1");
		expect(view.areaWeeks.map((w) => [w.weekStart, w.games])).toEqual([
			["2026-12-14", 1],
			["2026-12-21", 2],
			["2026-12-28", 3],
		]);
		const [first, second, third] = view.areaWeeks;
		expect(first?.costs.opening).toBe(30);
		expect(first?.costs.endgame).toBe(0);
		expect(second?.costs.opening).toBe(15);
		expect(second?.costs.endgame).toBe(5);
		expect(third?.costs.endgame).toBe(10);
		expect(Object.keys(third?.costs ?? {}).sort()).toEqual([
			"endgame",
			"middlegame",
			"missed_wins",
			"opening",
			"rushed",
			"time_trouble",
		]);
	});

	test("001 US6.3 progress.target-rating: a target per time class shows, and clearing it removes it", async () => {
		await addPlayer(t.db, "p1", "alice");
		const set = (
			n: number,
			key: "target_rating.blitz" | "target_rating.rapid",
			value: number | null,
		) =>
			appendSetting(t.db, "p1", {
				id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
				deviceId: "phone",
				key,
				value,
				madeAt: new Date(Date.UTC(2026, 11, n)),
			});
		expect((await progressView(t.db, "p1")).targets).toEqual({
			blitz: null,
			rapid: null,
		});
		await set(1, "target_rating.blitz", 2000);
		expect((await progressView(t.db, "p1")).targets).toEqual({
			blitz: 2000,
			rapid: null,
		});
		await set(2, "target_rating.blitz", null);
		await set(3, "target_rating.rapid", 1800);
		expect((await progressView(t.db, "p1")).targets).toEqual({
			blitz: null,
			rapid: 1800,
		});
	});
});
