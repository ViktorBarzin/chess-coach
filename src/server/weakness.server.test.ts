import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
	addAnalysedGame,
	addFlag,
	addMistake,
	addPlayer,
	adminUrl,
	freshDb,
	linkGame,
	type TestDb,
} from "#/server/player.server.testing";
import {
	analysedWindow,
	mistakesForArea,
	weaknessView,
} from "#/server/weakness.server";

const day = (n: number) => new Date(Date.UTC(2026, 10, 1 + n, 12));
const FAR = new Date("2100-01-01T00:00:00Z");

describe.skipIf(!adminUrl)("weakness.server", () => {
	let t: TestDb;
	beforeEach(async () => {
		t = await freshDb("weakness_test");
	});
	afterEach(() => t.drop());

	test("weakness.visible: each area's cost, its Game count and the Mistakes behind it", async () => {
		await addPlayer(t.db, "p1", "alice");
		await addAnalysedGame(t.db, "p1", "alice", {
			id: "g1",
			endTime: day(1),
			mistakes: [
				{ loss: 20, area: "opening" },
				{ loss: 30, area: "time_trouble" },
			],
		});
		await addAnalysedGame(t.db, "p1", "alice", {
			id: "g2",
			endTime: day(2),
			colour: "black",
			mistakes: [{ loss: 12, area: "opening" }],
			// A Missed Win Game with no Missed Wins Mistake: 90 - 50 = 40.
			flag: { peakWin: 90, missedWin: true, result: "draw" },
		});

		const view = await weaknessView(t.db, "p1");
		expect(view.games).toBe(2);
		expect(view.thresholds.winningLine).toBe(80);
		const byArea = Object.fromEntries(view.areas.map((a) => [a.candidate, a]));
		expect(byArea.opening).toEqual({
			candidate: "opening",
			cost: 16,
			mistakes: 2,
		});
		expect(byArea.time_trouble).toEqual({
			candidate: "time_trouble",
			cost: 15,
			mistakes: 1,
		});
		expect(byArea.missed_wins).toEqual({
			candidate: "missed_wins",
			cost: 20,
			mistakes: 0,
		});
		expect(view.areas).toHaveLength(6);

		const opening = await mistakesForArea(t.db, "p1", "opening");
		expect(opening.map((m) => [m.gameId, m.loss])).toEqual([
			["g1", 20],
			["g2", 12],
		]);
		const first = opening[0];
		expect(first?.pv).toEqual(["g1f3", "b8c6", "f1b5"]);
		expect(first?.best).toBe("g1f3");
		expect(first?.url).toContain("g1");
		expect(opening[1]?.colour).toBe("black");
	});

	test("analysedWindow: last 100 derived Games before the cut, newest first", async () => {
		await addPlayer(t.db, "p1", "alice");
		for (let i = 0; i < 103; i++) {
			await addAnalysedGame(t.db, "p1", "alice", {
				id: `g${i}`,
				endTime: day(i),
				mistakes: [{ loss: 10, area: "endgame" }],
			});
		}
		await addAnalysedGame(t.db, "p1", "alice", {
			id: "queued",
			endTime: day(200),
			analysis: "queued",
		});
		await addAnalysedGame(t.db, "p1", "alice", {
			id: "underived",
			endTime: day(201),
			analysis: "done",
		});

		const all = await analysedWindow(t.db, "p1", FAR);
		expect(all.gameIds).toHaveLength(100);
		expect(all.gameIds[0]).toBe("g102");
		expect(all.gameIds.at(-1)).toBe("g3");
		expect(all.mistakes).toHaveLength(100);

		const cut = await analysedWindow(t.db, "p1", day(5), 3);
		expect(cut.gameIds).toEqual(["g4", "g3", "g2"]);
		expect(cut.games.map((g) => g.flag.colour)).toEqual([
			"white",
			"white",
			"white",
		]);
	});

	test("access.own-data: another Player's and set-aside rows never appear", async () => {
		await addPlayer(t.db, "p1", "alice", { setAside: ["oldalice"] });
		await addPlayer(t.db, "p2", "bob");
		// p1's own Game.
		await addAnalysedGame(t.db, "p1", "alice", {
			id: "mine",
			endTime: day(1),
			mistakes: [{ loss: 10, area: "endgame" }],
		});
		// p1's set-aside account.
		await addAnalysedGame(t.db, "p1", "oldalice", {
			id: "old",
			endTime: day(2),
			mistakes: [{ loss: 50, area: "endgame" }],
		});
		// Another Player's Game.
		await addAnalysedGame(t.db, "p2", "bob", {
			id: "bobs",
			endTime: day(3),
			mistakes: [{ loss: 70, area: "endgame" }],
		});

		const view = await weaknessView(t.db, "p1");
		expect(view.games).toBe(1);
		expect(view.areas.find((a) => a.candidate === "endgame")?.cost).toBe(10);
		const mistakes = await mistakesForArea(t.db, "p1", "endgame");
		expect(mistakes.map((m) => m.gameId)).toEqual(["mine"]);
		expect((await analysedWindow(t.db, "p1", FAR)).gameIds).toEqual(["mine"]);
	});

	test("access.own-data: a shared Game counts only the Player's own colour", async () => {
		await addPlayer(t.db, "p1", "alice");
		await addPlayer(t.db, "p2", "bob");
		await addAnalysedGame(t.db, "p1", "alice", {
			id: "shared",
			endTime: day(1),
			opponent: "bob",
			mistakes: [{ loss: 15, area: "opening" }],
		});
		// Bob played black in the same Game.
		await linkGame(t.db, "p2", "shared", "bob", "black");
		await addFlag(t.db, "shared", "black");
		await addMistake(t.db, {
			gameId: "shared",
			ply: 21,
			colour: "black",
			loss: 40,
			area: "opening",
		});

		expect(
			(await mistakesForArea(t.db, "p1", "opening")).map((m) => m.loss),
		).toEqual([15]);
		expect(
			(await mistakesForArea(t.db, "p2", "opening")).map((m) => m.loss),
		).toEqual([40]);
		expect(
			(await weaknessView(t.db, "p2")).areas.find(
				(a) => a.candidate === "opening",
			)?.cost,
		).toBe(40);
	});

	test("a Player with no Linked Account sees zero Games", async () => {
		await addPlayer(t.db, "p1", null);
		const view = await weaknessView(t.db, "p1");
		expect(view.games).toBe(0);
		expect(view.areas.every((a) => a.cost === 0)).toBe(true);
	});
});
