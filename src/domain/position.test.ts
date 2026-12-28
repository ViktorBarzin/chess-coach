import { describe, expect, test } from "bun:test";
import {
	EARLY_ENDGAME_MOVES,
	LATE_ENDGAME_MOVES,
	PROMOTION_AFTER_ENDGAME_MOVES,
	QUIET_MOVES,
} from "./__fixtures__/games";
import { fenAt, phases } from "./position";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

describe("fenAt", () => {
	test("position.fen: the position before a ply", () => {
		expect(fenAt(QUIET_MOVES, 0)).toBe(START);
		expect(fenAt(["e2e4", "e7e5"], 1)).toBe(
			"rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
		);
	});

	test("position.fen: promotions in UCI", () => {
		const moves = [
			"e2e4",
			"d7d5",
			"e4d5",
			"c7c6",
			"d5c6",
			"g8f6",
			"c6b7",
			"b8d7",
			"b7a8q",
		];
		expect(fenAt(moves, 9).split(" ")[0]).toBe(
			"Q1bqkb1r/p2npppp/5n2/8/8/8/PPPP1PPP/RNBQKBNR",
		);
	});
});

describe("phases", () => {
	test("weakness.game-phase: moves 1 to 12 are opening, then middlegame without an endgame", () => {
		const p = phases(QUIET_MOVES);
		expect(p).toHaveLength(40);
		expect(p.slice(0, 24).every((x) => x === "opening")).toBe(true);
		expect(p.slice(24).every((x) => x === "middlegame")).toBe(true);
	});

	test("weakness.game-phase: endgame from the first position with 6 or fewer pieces", () => {
		const p = phases(LATE_ENDGAME_MOVES);
		expect(p.slice(0, 24).every((x) => x === "opening")).toBe(true);
		expect(p.slice(24, 34).every((x) => x === "middlegame")).toBe(true);
		expect(p.slice(34).every((x) => x === "endgame")).toBe(true);
	});

	test("weakness.game-phase: opening wins up to move 12, an earlier endgame applies from move 13", () => {
		const p = phases(EARLY_ENDGAME_MOVES);
		expect(p.slice(0, 24).every((x) => x === "opening")).toBe(true);
		expect(p.slice(24).every((x) => x === "endgame")).toBe(true);
	});

	test("weakness.game-phase: endgame is sticky after a promotion adds pieces back", () => {
		const moves = PROMOTION_AFTER_ENDGAME_MOVES;
		const board = fenAt(moves, 56).split(" ")[0] ?? "";
		expect(board.replace(/[^nbrqNBRQ]/g, "")).toHaveLength(7);
		const p = phases(moves);
		expect(p).toHaveLength(57);
		expect(p.slice(34).every((x) => x === "endgame")).toBe(true);
	});
});
