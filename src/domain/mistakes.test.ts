import { describe, expect, test } from "bun:test";
import {
	evalsFor,
	LATE_ENDGAME_MOVES,
	QUIET_MOVES,
	quietGame,
	steadyClocks,
} from "./__fixtures__/games";
import { findMistakes, isMistake } from "./mistakes";
import { fenAt } from "./position";
import type { Score, Thresholds } from "./types";
import { sideToMove, winChance } from "./win-chance";

const T: Thresholds = {
	rushedS: { blitz: 5, rapid: 10 },
	timeTroubleShare: 0.1,
	winningLine: 80,
};

/** Blitz clocks (6 s a move) with White's clock after move ply 18 and ply 20 set. */
function clocksAround20(after18: number, after20: number): number[] {
	const clocks = steadyClocks(QUIET_MOVES.length);
	clocks[18] = after18;
	clocks[20] = after20;
	return clocks;
}

/** A White Mistake at ply 20: level before, -300 after. */
const DROP_AT_20 = { 20: { cp: 0 }, 21: { cp: -300 } };

const cp = (n: number): Score => ({ cp: n, mate: null });

describe("winChance", () => {
	test("mistake.win-chance: the lichess formula from either side", () => {
		expect(winChance(cp(0), "white", "white")).toBe(50);
		expect(winChance(cp(100), "white", "black")).toBeCloseTo(59.1, 1);
		expect(winChance(cp(100), "black", "white")).toBeCloseTo(40.9, 1);
		expect(sideToMove(0)).toBe("white");
		expect(sideToMove(7)).toBe("black");
	});

	test("mistake.win-chance: centipawns clamped to +-1000", () => {
		const cap = winChance(cp(1000), "white", "white");
		const floor = winChance(cp(-1000), "white", "white");
		expect(cap).toBeCloseTo(97.54, 2);
		expect(floor).toBeCloseTo(100 - cap, 10);
		expect(winChance(cp(5000), "white", "white")).toBe(cap);
		expect(winChance(cp(-5000), "white", "white")).toBe(floor);
	});

	test("mistake.win-chance: mates score +-1000 for the side that mates", () => {
		const cap = winChance(cp(1000), "white", "white");
		const floor = winChance(cp(-1000), "white", "white");
		expect(winChance({ cp: null, mate: 3 }, "white", "black")).toBe(cap);
		expect(winChance({ cp: null, mate: 3 }, "black", "black")).toBe(floor);
		expect(winChance({ cp: null, mate: -2 }, "black", "white")).toBe(cap);
		// mate = 0: the side to move is checkmated.
		expect(winChance({ cp: null, mate: 0 }, "white", "white")).toBe(floor);
		expect(winChance({ cp: null, mate: 0 }, "white", "black")).toBe(cap);
	});
});

describe("findMistakes", () => {
	test("001 US4.1 mistake.threshold: a loss of 10 or more is a Mistake, 9.9 is not", () => {
		expect(isMistake(10)).toBe(true);
		expect(isMistake(9.9)).toBe(false);

		const game = quietGame();
		// cp -111 loses 10.08 points from level, cp -110 loses 9.99.
		const over = findMistakes(
			game,
			evalsFor(game, { 21: { cp: -111 } }),
			"white",
			T,
		);
		expect(over.mistakes.map((m) => m.ply)).toEqual([20]);
		expect(over.mistakes[0]?.loss).toBeCloseTo(10.08, 2);

		const under = findMistakes(
			game,
			evalsFor(game, { 21: { cp: -110 } }),
			"white",
			T,
		);
		expect(under.mistakes).toEqual([]);
	});

	test("001 US4.2 mistake.feeds-training: a Mistake has its position, moves, win chances and clock", () => {
		const game = quietGame();
		const evals = evalsFor(game, DROP_AT_20);
		const [m] = findMistakes(game, evals, "white", T).mistakes;
		expect(m).toEqual({
			ply: 20,
			colour: "white",
			fen: fenAt(QUIET_MOVES, 20),
			played: "d2d3",
			best: "best20",
			winBefore: 50,
			winAfter: winChance(cp(-300), "white", "black"),
			loss: 50 - winChance(cp(-300), "white", "black"),
			phase: "opening",
			tags: [],
			area: "opening",
			// White's clock after move 10 with 6 s a move and 2 s increment.
			clockLeftCs: 14_000,
			spentCs: 600,
		});
		// The continuation is the eval's principal variation, keyed by the same ply.
		expect(evals[m?.ply ?? -1]?.best).toBe(m?.best ?? "");
	});

	test("001 US4.3 weakness.rushed-moves: under the Rushed Moves time with more than half the clock left", () => {
		// 3 s spent with 140 s of 180 left: rushed.
		const rushed = quietGame({ clocksCs: clocksAround20(14_000, 13_900) });
		const [m] = findMistakes(
			rushed,
			evalsFor(rushed, DROP_AT_20),
			"white",
			T,
		).mistakes;
		expect(m?.spentCs).toBe(300);
		expect(m?.tags).toEqual(["rushed"]);
		expect(m?.area).toBe("rushed");

		// Exactly 5 s is not under 5 s.
		const five = quietGame({ clocksCs: clocksAround20(14_000, 13_700) });
		expect(
			findMistakes(five, evalsFor(five, DROP_AT_20), "white", T).mistakes[0]
				?.tags,
		).toEqual([]);

		// 2 s spent with exactly half the clock left: not rushed.
		const half = quietGame({ clocksCs: clocksAround20(9_000, 9_000) });
		expect(
			findMistakes(half, evalsFor(half, DROP_AT_20), "white", T).mistakes[0]
				?.tags,
		).toEqual([]);

		// Rapid uses its own time: 6 s a move is rushed at 10 s.
		const rapid = quietGame({
			timeControl: "600",
			timeClass: "rapid",
			clocksCs: steadyClocks(QUIET_MOVES.length, 600, 60_000, 0),
		});
		expect(
			findMistakes(rapid, evalsFor(rapid, DROP_AT_20), "white", T).mistakes[0]
				?.tags,
		).toEqual(["rushed"]);
	});

	test("001 US4.4 weakness.time-trouble: less than the Time Trouble share of the starting clock left", () => {
		// 17 s left of 180 (under 18 s), 10 s spent.
		const short = quietGame({ clocksCs: clocksAround20(1_700, 900) });
		const [m] = findMistakes(
			short,
			evalsFor(short, DROP_AT_20),
			"white",
			T,
		).mistakes;
		expect(m?.clockLeftCs).toBe(1_700);
		expect(m?.tags).toEqual(["time_trouble"]);
		expect(m?.area).toBe("time_trouble");

		// Exactly 18 s is not less than 10%.
		const edge = quietGame({ clocksCs: clocksAround20(1_800, 1_000) });
		expect(
			findMistakes(edge, evalsFor(edge, DROP_AT_20), "white", T).mistakes[0]
				?.tags,
		).toEqual([]);
	});

	test("001 US4.5 weakness.missed-wins: a winning position drawn or lost is a Missed Win Game", () => {
		const peak = { 10: { cp: 500 } };
		const drawn = quietGame({ whiteResult: "agreed", blackResult: "agreed" });
		expect(findMistakes(drawn, evalsFor(drawn, peak), "white", T).flag).toEqual(
			{
				colour: "white",
				peakWin: winChance(cp(500), "white", "white"),
				missedWin: true,
				result: "draw",
			},
		);

		const lost = quietGame({ whiteResult: "timeout", blackResult: "win" });
		expect(
			findMistakes(lost, evalsFor(lost, peak), "white", T).flag.missedWin,
		).toBe(true);

		const won = quietGame();
		expect(
			findMistakes(won, evalsFor(won, peak), "white", T).flag,
		).toMatchObject({
			missedWin: false,
			result: "win",
		});

		// 79.97 is below the winning line.
		expect(
			findMistakes(drawn, evalsFor(drawn, { 10: { cp: 376 } }), "white", T).flag
				.missedWin,
		).toBe(false);

		// Black's flag uses Black's win chance: White's +500 is no win for Black.
		const black = findMistakes(drawn, evalsFor(drawn, peak), "black", T).flag;
		expect(black.missedWin).toBe(false);
		expect(black.peakWin).toBe(50);
	});

	test("001 US4.5 weakness.missed-wins: a Mistake whose best move kept a winning position", () => {
		const game = quietGame({ clocksCs: clocksAround20(1_700, 900) });
		const evals = evalsFor(game, { 20: { cp: 400 }, 21: { cp: 0 } });
		const [m] = findMistakes(game, evals, "white", T).mistakes;
		expect(m?.winBefore).toBeGreaterThanOrEqual(80);
		// Missed Wins comes before Time Trouble in the one-area order.
		expect(m?.tags).toEqual(["time_trouble", "missed_win"]);
		expect(m?.area).toBe("missed_wins");

		// A mate thrown away is a Missed Win too.
		const mate = findMistakes(
			game,
			evalsFor(game, { 20: { mate: 2, cp: null }, 21: { mate: -3, cp: null } }),
			"white",
			T,
		).mistakes[0];
		expect(mate?.loss).toBeCloseTo(95.09, 2);
		expect(mate?.area).toBe("missed_wins");

		// Just under the winning line: no tag.
		const below = findMistakes(
			game,
			evalsFor(game, { 20: { cp: 376 }, 21: { cp: 0 } }),
			"white",
			T,
		).mistakes[0];
		expect(below?.tags).toEqual(["time_trouble"]);
	});

	test("mistake.only-own-moves: only the given colour's moves are scanned", () => {
		const game = quietGame();
		const scores: Record<number, { cp: number }> = { 21: { cp: 0 } };
		for (let ply = 22; ply <= game.moves.length; ply++)
			scores[ply] = { cp: 300 };
		const evals = evalsFor(game, scores);

		expect(findMistakes(game, evals, "white", T).mistakes).toEqual([]);
		const black = findMistakes(game, evals, "black", T).mistakes;
		expect(black.map((m) => [m.ply, m.colour, m.played])).toEqual([
			[21, "black", "f7e8"],
		]);
		expect(black[0]?.fen.split(" ")[1]).toBe("b");
	});

	test("weakness.game-phase: each Mistake carries its phase and falls back to it as its area", () => {
		const game = quietGame({ id: "late", moves: LATE_ENDGAME_MOVES });
		const evals = evalsFor(game, {
			3: { cp: -300 },
			27: { cp: -300 },
			37: { cp: -300 },
		});
		const found = findMistakes(game, evals, "white", T).mistakes;
		expect(found.map((m) => [m.ply, m.phase, m.area])).toEqual([
			[2, "opening", "opening"],
			[26, "middlegame", "middlegame"],
			[36, "endgame", "endgame"],
		]);
	});

	test("weakness.no-clock: a Game without clocks gets phase and Missed Wins but no clock tags", () => {
		const game = quietGame({ clocksCs: null });
		const evals = evalsFor(game, {
			20: { cp: 400 },
			21: { cp: 0 },
			25: { cp: -300 },
		});
		const found = findMistakes(game, evals, "white", T).mistakes;
		expect(
			found.map((m) => [m.ply, m.tags, m.area, m.clockLeftCs, m.spentCs]),
		).toEqual([
			[20, ["missed_win"], "missed_wins", null, null],
			[24, [], "middlegame", null, null],
		]);

		// A daily control has clocks but no starting clock: no clock tags either.
		const daily = quietGame({
			timeControl: "1/86400",
			clocksCs: clocksAround20(1_700, 900),
		});
		const [m] = findMistakes(
			daily,
			evalsFor(daily, DROP_AT_20),
			"white",
			T,
		).mistakes;
		expect(m?.tags).toEqual([]);
		expect(m?.clockLeftCs).toBeNull();
	});
});
