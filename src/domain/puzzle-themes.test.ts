import { describe, expect, test } from "bun:test";
import { CANDIDATE_THEMES, pickPuzzles, puzzlePhase } from "./puzzle-themes";
import type { PuzzleInfo } from "./training-types";
import { CANDIDATES } from "./types";

const puzzle = (id: string, rating: number, themes: string[]): PuzzleInfo => ({
	id,
	fen: "8/8/8/8/8/8/8/8 w - - 0 1",
	moves: ["a1a2", "a2a3"],
	rating,
	themes,
});

describe("CANDIDATE_THEMES", () => {
	test("puzzle.match: the theme table of plan 002", () => {
		expect(CANDIDATE_THEMES).toEqual({
			opening: ["opening"],
			middlegame: ["middlegame"],
			endgame: ["endgame"],
			missed_wins: [
				"advantage",
				"crushing",
				"mateIn2",
				"mateIn3",
				"mateIn4",
				"mateIn5",
			],
			time_trouble: ["short", "oneMove"],
			rushed: ["defensiveMove", "quietMove", "intermezzo"],
		});
		for (const c of CANDIDATES)
			expect(CANDIDATE_THEMES[c].length).toBeGreaterThan(0);
	});

	test("focus-rule.phase-filter: a puzzle's phase comes from its phase theme", () => {
		expect(puzzlePhase(["fork", "endgame", "short"])).toBe("endgame");
		expect(puzzlePhase(["opening", "advantage"])).toBe("opening");
		expect(puzzlePhase(["mateIn2"])).toBeNull();
	});
});

describe("pickPuzzles", () => {
	const pool = [
		puzzle("e1", 1500, ["endgame", "short"]),
		puzzle("e2", 1640, ["endgame"]),
		puzzle("e3", 1660, ["endgame"]),
		puzzle("e4", 1350, ["endgame"]),
		puzzle("m1", 1500, ["middlegame", "advantage"]),
		puzzle("m2", 1450, ["middlegame", "crushing"]),
		puzzle("q1", 1520, ["middlegame", "quietMove"]),
		puzzle("o1", 1480, ["opening"]),
	];

	test("puzzle.match: theme of the area and rating within 150", () => {
		const ids = pickPuzzles(pool, "endgame", 1500, new Set(), 10, "player-1");
		expect(new Set(ids)).toEqual(new Set(["e1", "e2", "e4"]));
	});

	test("puzzle.never-new-twice: a seen puzzle is not picked", () => {
		const ids = pickPuzzles(
			pool,
			"endgame",
			1500,
			new Set(["e1"]),
			10,
			"player-1",
		);
		expect(new Set(ids)).toEqual(new Set(["e2", "e4"]));
	});

	test("puzzle.match: the order is stable for a seed, differs across seeds, and n caps it", () => {
		const big = Array.from({ length: 50 }, (_, i) =>
			puzzle(`x${i}`, 1500, ["endgame"]),
		);
		const a = pickPuzzles(big, "endgame", 1500, new Set(), 50, "player-1");
		expect(
			pickPuzzles(
				[...big].reverse(),
				"endgame",
				1500,
				new Set(),
				50,
				"player-1",
			),
		).toEqual(a);
		expect(
			pickPuzzles(big, "endgame", 1500, new Set(), 50, "player-2"),
		).not.toEqual(a);
		expect(pickPuzzles(big, "endgame", 1500, new Set(), 5, "player-1")).toEqual(
			a.slice(0, 5),
		);
	});

	test("firstrun.puzzle-session: with no area the pick takes the areas in turn", () => {
		const many = [
			...Array.from({ length: 10 }, (_, i) =>
				puzzle(`w${i}`, 1500, ["advantage", "middlegame"]),
			),
			...Array.from({ length: 10 }, (_, i) =>
				puzzle(`t${i}`, 1500, ["short", "endgame"]),
			),
			...Array.from({ length: 10 }, (_, i) =>
				puzzle(`r${i}`, 1500, ["quietMove"]),
			),
		];
		const ids = pickPuzzles(many, null, 1500, new Set(), 6, "player-1");
		expect(ids.map((id) => id[0]).sort()).toEqual([
			"r",
			"r",
			"t",
			"t",
			"w",
			"w",
		]);
		expect(
			new Set(pickPuzzles(many, null, 1500, new Set(), 100, "s")),
		).toHaveProperty("size", 30);
	});
});
