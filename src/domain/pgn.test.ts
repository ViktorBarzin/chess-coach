import { describe, expect, test } from "bun:test";
import {
	CLOCKED_PGN,
	ILLEGAL_PGN,
	PARTLY_CLOCKED_PGN,
	PROMOTION_PGN,
} from "./__fixtures__/chesscom";
import { parsePgn } from "./pgn";

describe("parsePgn", () => {
	test("pgn.moves: main line as UCI with clocks in centiseconds", () => {
		expect(parsePgn(CLOCKED_PGN)).toEqual({
			moves: ["e2e4", "e7e5", "f1c4", "b8c6", "d1h5", "g8f6", "h5f7"],
			clocksCs: [18_150, 18_090, 17_900, 17_840, 17_720, 15_010, 17_500],
		});
	});

	test("pgn.clocks: null when any move lacks a clock", () => {
		const parsed = parsePgn(PARTLY_CLOCKED_PGN);
		expect(parsed.moves).toHaveLength(7);
		expect(parsed.clocksCs).toBeNull();
	});

	test("pgn.moves: promotions in UCI, side lines skipped, no clocks", () => {
		expect(parsePgn(PROMOTION_PGN)).toEqual({
			moves: [
				"e2e4",
				"d7d5",
				"e4d5",
				"c7c6",
				"d5c6",
				"g8f6",
				"c6b7",
				"b8d7",
				"b7a8q",
			],
			clocksCs: null,
		});
	});

	test("pgn.illegal: throws on an illegal move", () => {
		expect(() => parsePgn(ILLEGAL_PGN)).toThrow();
	});
});
