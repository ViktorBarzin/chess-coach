import { describe, expect, test } from "bun:test";

import type { GameReportMistake } from "#/client/replica/views";
import { fens } from "#/domain/position";

import { reportBoard, stepFrom } from "./report-board";

const MOVES = ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "f8c5"];
const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

function mistake(ply: number): GameReportMistake {
	return {
		ply,
		fen: fens(MOVES)[ply] as string,
		played: MOVES[ply] as string,
		best: "d2d4",
		pv: ["d2d4"],
		winBefore: 55,
		winAfter: 40,
		loss: 15,
		area: "opening",
		phase: "opening",
		ready: true,
	};
}

describe("005 Game Report board", () => {
	test("005 US3.1 report.board: the steps run from the start position to the last move", () => {
		const board = reportBoard({ moves: MOVES, mistakes: [] });
		expect(board.steps).toEqual([0, 1, 2, 3, 4, 5, 6]);
		expect(board.fenAt(0)).toBe(START);
		expect(board.fenAt(6)).toBe(fens(MOVES)[6] as string);
		expect(board.lastMoveAt(0)).toBeNull();
		expect(board.lastMoveAt(3)).toBe("g1f3");
		expect(stepFrom(board.steps, 0, -1)).toBe(0);
		expect(stepFrom(board.steps, 0, 1)).toBe(1);
		expect(stepFrom(board.steps, 6, 1)).toBe(6);
	});

	test("005 US3.2 report.mistakes: at a Mistake's step the board shows the position before it, the move played being moves[ply]", () => {
		const m = mistake(4);
		const board = reportBoard({ moves: MOVES, mistakes: [m] });
		expect(board.mistakeAt(4)).toBe(m);
		expect(board.fenAt(4)).toBe(m.fen);
		expect(MOVES[4]).toBe(m.played);
		expect(board.mistakeAt(3)).toBeUndefined();
	});

	test("005 US6.1 offline.reports: a bundle stored before 005 has no moves; its report steps through the Mistakes' own positions", () => {
		const board = reportBoard({
			moves: null,
			mistakes: [mistake(2), mistake(4)],
		});
		expect(board.steps).toEqual([2, 4]);
		expect(board.fenAt(4)).toBe(mistake(4).fen);
		expect(stepFrom(board.steps, 2, 1)).toBe(4);
		expect(stepFrom(board.steps, 0, 1)).toBe(2);
	});
});
