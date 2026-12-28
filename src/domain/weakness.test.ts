import { describe, expect, test } from "bun:test";
import {
	type AreaCosts,
	CANDIDATES,
	type CostInput,
	type GameFlag,
} from "./types";
import { areaCosts, pickFocus } from "./weakness";

const flag = (over: Partial<GameFlag> = {}): GameFlag => ({
	colour: "white",
	peakWin: 60,
	missedWin: false,
	result: "win",
	...over,
});

const zero = (): AreaCosts =>
	Object.fromEntries(CANDIDATES.map((c) => [c, 0])) as AreaCosts;

describe("areaCosts", () => {
	test("001 US4.6 weakness.cost: each Mistake's loss counts toward its one area, per Game", () => {
		const input: CostInput = {
			games: [
				{ gameId: "g1", flag: flag() },
				{ gameId: "g2", flag: flag({ result: "loss" }) },
				{ gameId: "g3", flag: flag({ result: "draw" }) },
				{ gameId: "g4", flag: flag() },
			],
			mistakes: [
				{ gameId: "g1", loss: 20, area: "opening" },
				{ gameId: "g1", loss: 12, area: "rushed" },
				{ gameId: "g2", loss: 40, area: "time_trouble" },
				{ gameId: "g2", loss: 16, area: "endgame" },
				{ gameId: "g3", loss: 10, area: "middlegame" },
				{ gameId: "g3", loss: 14, area: "opening" },
			],
		};
		expect(areaCosts(input)).toEqual({
			missed_wins: 0,
			time_trouble: 10,
			rushed: 3,
			opening: 8.5,
			middlegame: 2.5,
			endgame: 4,
		});
	});

	test("001 US4.6 weakness.cost: a Missed Win Game with no Missed Wins Mistake adds peak minus result", () => {
		const input: CostInput = {
			games: [
				// Drawn from 90: 90 - 50 = 40.
				{
					gameId: "drawn",
					flag: flag({ peakWin: 90, missedWin: true, result: "draw" }),
				},
				// Lost from 85: 85 - 0 = 85.
				{
					gameId: "lost",
					flag: flag({ peakWin: 85, missedWin: true, result: "loss" }),
				},
				// Has a Missed Wins Mistake: only its loss counts, not the peak.
				{
					gameId: "blown",
					flag: flag({ peakWin: 95, missedWin: true, result: "loss" }),
				},
				{ gameId: "won", flag: flag() },
			],
			mistakes: [
				{ gameId: "lost", loss: 30, area: "time_trouble" },
				{ gameId: "blown", loss: 75, area: "missed_wins" },
			],
		};
		const costs = areaCosts(input);
		expect(costs.missed_wins).toBe((40 + 85 + 75) / 4);
		expect(costs.time_trouble).toBe(30 / 4);
	});

	test("001 US4.6 weakness.cost: every area is 0 with no Games", () => {
		expect(areaCosts({ games: [], mistakes: [] })).toEqual(zero());
	});
});

describe("pickFocus", () => {
	test("focus.weekly-pick: the area with the highest cost", () => {
		const costs = { ...zero(), rushed: 4, endgame: 6.5, opening: 6 };
		expect(pickFocus(costs, 10)).toEqual({
			kind: "picked",
			candidate: "endgame",
		});
		expect(pickFocus(costs, 100)).toEqual({
			kind: "picked",
			candidate: "endgame",
		});
	});

	test("focus.weekly-pick: a tie goes to the earlier candidate", () => {
		const costs = { ...zero(), rushed: 6, endgame: 6, opening: 6 };
		expect(pickFocus(costs, 20)).toEqual({
			kind: "picked",
			candidate: "rushed",
		});
		expect(pickFocus(zero(), 20)).toEqual({
			kind: "picked",
			candidate: "missed_wins",
		});
	});

	test("focus.too-few-games: below 10 Analysed Games no Focus, with how many more", () => {
		const costs = { ...zero(), opening: 9 };
		expect(pickFocus(costs, 0)).toEqual({ kind: "too_few", needed: 10 });
		expect(pickFocus(costs, 9)).toEqual({ kind: "too_few", needed: 1 });
	});
});
