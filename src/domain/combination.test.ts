import { describe, expect, test } from "bun:test";
import {
	after,
	cp,
	MATE_AT_TWO,
	mate,
	NO_CHECKS,
	THREE_MOVES,
} from "./__fixtures__/combination";
import {
	type ComboPosition,
	comboAsked,
	judgeComboMove,
	nextPosition,
	storedContinuation,
} from "./combination";
import { gradeDrill, hintMove } from "./solve";
import type { Attempt } from "./training-types";

type OnLine = Extract<ComboPosition, { on: "line" }>;

function onLine(pos: ComboPosition | "end"): OnLine {
	if (pos === "end" || pos.on !== "line")
		throw new Error(`expected a line position, got ${JSON.stringify(pos)}`);
	return pos;
}

const SOLVED_FIRST: Attempt = {
	wrongTry: false,
	shown: false,
	timedOut: false,
	hints: 0,
	best: true,
};

describe("comboAsked and nextPosition", () => {
	test("002 US6.4 combo.after-first-move: a 3-move line asks for 3 moves, each step its stored reply, then ends", () => {
		expect(comboAsked(THREE_MOVES)).toBe(3);
		const two = onLine(nextPosition(THREE_MOVES, ["g1f3"]));
		expect(two).toMatchObject({
			on: "line",
			step: 2,
			reply: "b8c6",
			lineMove: "f1b5",
			fen: after(THREE_MOVES.fen, "g1f3", "b8c6"),
		});
		const three = onLine(nextPosition(THREE_MOVES, ["g1f3", "f1b5"]));
		expect(three).toMatchObject({ step: 3, reply: "a7a6", lineMove: "b5a4" });
		expect(nextPosition(THREE_MOVES, ["g1f3", "f1b5", "b5a4"])).toBe("end");
	});

	test("002 US6.8 combo.checks-pending: with no checks the Drill asks only for the first move", () => {
		expect(comboAsked(NO_CHECKS)).toBe(1);
		expect(nextPosition(NO_CHECKS, ["g1f3"])).toBe("end");
		expect(nextPosition(NO_CHECKS, ["f1c4"])).toBe("end");
		const lengthOne = {
			...THREE_MOVES,
			combination: { length: 1 as const, steps: [], tailPv: ["b8c6"] },
		};
		expect(comboAsked(lengthOne)).toBe(1);
		expect(nextPosition(lengthOne, ["g1f3"])).toBe("end");
	});

	test("002 US6.9 combo.after-first-move: a line that ends in mate at the 2nd move ends there with 2 moves", () => {
		expect(comboAsked(MATE_AT_TWO)).toBe(2);
		expect(onLine(nextPosition(MATE_AT_TWO, ["e3e8"]))).toMatchObject({
			step: 2,
			reply: "d8e8",
			lineMove: "e2e8",
		});
		expect(nextPosition(MATE_AT_TWO, ["e3e8", "e2e8"])).toBe("end");
	});

	test("002 US6.9 combo.after-first-move: off the line a mate ends the Combination before 3 moves", () => {
		// The stored best is g2g3, so Re8+ is a right move off the line.
		const view = {
			...MATE_AT_TWO,
			moveEvals: [mate("g2g3", 1), mate("e3e8", 1)],
		};
		expect(nextPosition(view, ["e3e8"])).toEqual({
			on: "device",
			step: 2,
			after: after(MATE_AT_TWO.fen, "e3e8"),
		});
		expect(nextPosition(view, ["e3e8", "e2e8"], ["d8e8"])).toBe("end");
	});

	test("002 US6.3 combo.off-line: a right move off the line hands the next reply to the device engine, up to 3 moves", () => {
		// First move off the line: Bc4 instead of Nf3.
		expect(nextPosition(THREE_MOVES, ["f1c4"])).toEqual({
			on: "device",
			step: 2,
			after: after(THREE_MOVES.fen, "f1c4"),
		});
		expect(nextPosition(THREE_MOVES, ["f1c4", "g1f3"], ["g8f6"])).toEqual({
			on: "device",
			step: 3,
			after: after(THREE_MOVES.fen, "f1c4", "g8f6", "g1f3"),
		});
		expect(
			nextPosition(THREE_MOVES, ["f1c4", "g1f3", "b1c3"], ["g8f6", "b8c6"]),
		).toBe("end");
		// Second move off the line: the stored reply b8c6 was played, then Bc4.
		expect(nextPosition(THREE_MOVES, ["g1f3", "f1c4"])).toEqual({
			on: "device",
			step: 3,
			after: after(THREE_MOVES.fen, "g1f3", "b8c6", "f1c4"),
		});
		expect(() => nextPosition(THREE_MOVES, ["f1c4", "g1f3"])).toThrow(
			"no reply",
		);
	});

	test("002 US6.3 combo.off-line: a move that transposes back onto the line stays with the device engine", () => {
		// Bb5 Nc6 Nf3 reaches the line's position after Nf3 Nc6 Bb5.
		const pos = nextPosition(THREE_MOVES, ["f1b5", "g1f3"], ["b8c6"]);
		expect(pos).toMatchObject({ on: "device", step: 3 });
	});

	test("002 US6.2 combo.within-5-points: castling given as king onto rook counts as the line's move", () => {
		// After Nf3 Nc6 Bc4 Nf6 White castles; the line's first move is O-O.
		const fen = after(THREE_MOVES.fen, "g1f3", "b8c6", "f1c4", "g8f6");
		const view = {
			...THREE_MOVES,
			fen,
			moveEvals: [cp("e1g1", 50), cp("d2d3", 20)],
			combination: {
				length: 2 as const,
				steps: [
					{
						step: 2 as const,
						reply: "f8c5",
						fen: after(fen, "e1g1", "f8c5"),
						lineMove: "d2d3",
						moveEvals: [cp("d2d3", 50)],
					},
				],
				tailPv: [],
			},
		};
		expect(nextPosition(view, ["e1h1"])).toMatchObject({
			on: "line",
			step: 2,
			reply: "f8c5",
		});
	});
});

describe("judgeComboMove", () => {
	test("002 US6.2 combo.within-5-points: on the line a move within 5 points of the stored best is right", () => {
		const two = onLine(nextPosition(THREE_MOVES, ["g1f3"]));
		expect(judgeComboMove(two, "f1b5", "white")).toMatchObject({
			right: true,
			best: true,
			bestUci: "f1b5",
		});
		expect(judgeComboMove(two, "f1c4", "white")).toMatchObject({
			right: true,
			best: false,
			bestUci: "f1b5",
		});
		expect(judgeComboMove(two, "f3g5", "white")).toMatchObject({
			right: false,
			best: false,
		});
		const three = onLine(nextPosition(THREE_MOVES, ["g1f3", "f1b5"]));
		expect(judgeComboMove(three, "b5c6", "white").right).toBe(true);
		expect(judgeComboMove(three, "b5c4", "white").right).toBe(false);
	});
});

describe("Combination grades", () => {
	test("002 US6.4 combo.grade: every move right at its first Try, no Hint, the first the best: Solved and Good", () => {
		for (const asked of [2, 3] as const)
			for (const offLine of [false, true])
				expect(
					gradeDrill({
						...SOLVED_FIRST,
						combo: { asked, slipAt: null, slip: null, offLine },
					}),
				).toEqual({ solved: true, grade: "good" });
		// A later right move that is not the line's counts the same.
		const two = onLine(nextPosition(THREE_MOVES, ["g1f3"]));
		expect(judgeComboMove(two, "d2d4", "white").right).toBe(true);
	});

	test("002 US6.5 combo.wrong-try: a wrong first Try at a later move makes it Hard and not Solved, not Again", () => {
		expect(
			gradeDrill({
				...SOLVED_FIRST,
				combo: { asked: 3, slipAt: 2, slip: "wrong", offLine: false },
			}),
		).toEqual({ solved: false, grade: "hard" });
		// The Try is taken back: the position to find stays the same step.
		const two = onLine(nextPosition(THREE_MOVES, ["g1f3"]));
		expect(judgeComboMove(two, "f3g5", "white").right).toBe(false);
		expect(onLine(nextPosition(THREE_MOVES, ["g1f3"])).step).toBe(2);
	});

	test("002 US6.6 combo.show-answer: Show answer at a later move plays only that move, the line goes on, Hard and not Solved", () => {
		const two = onLine(nextPosition(THREE_MOVES, ["g1f3"]));
		// Show answer plays the step's best move, which is the line's here.
		const shown = judgeComboMove(two, two.lineMove, "white").bestUci;
		expect(shown).toBe("f1b5");
		expect(onLine(nextPosition(THREE_MOVES, ["g1f3", shown]))).toMatchObject({
			step: 3,
			reply: "a7a6",
		});
		expect(
			gradeDrill({
				...SOLVED_FIRST,
				combo: { asked: 3, slipAt: 2, slip: "shown", offLine: false },
			}),
		).toEqual({ solved: false, grade: "hard" });
	});

	test("002 US6.7 combo.hint: a Hint at a later move marks that move's squares and makes it Hard but Solved", () => {
		const three = onLine(nextPosition(THREE_MOVES, ["g1f3", "f1b5"]));
		const source = { kind: "move", uci: three.lineMove } as const;
		expect(hintMove(source, 0)).toEqual({ from: "b5", to: "a4" });
		expect(
			gradeDrill({
				...SOLVED_FIRST,
				combo: { asked: 3, slipAt: 3, slip: "hint", offLine: false },
			}),
		).toEqual({ solved: true, grade: "hard" });
		// Reset replays from the start: the first move's position is asked again.
		expect(onLine(nextPosition(THREE_MOVES, ["g1f3"])).step).toBe(2);
	});

	test("002 US6.10 solve.first-try: after a wrong first Try the Drill ends at its first move, Again, and the Review goes on along the stored line", () => {
		expect(gradeDrill({ ...SOLVED_FIRST, wrongTry: true })).toEqual({
			solved: false,
			grade: "again",
		});
		expect(storedContinuation(THREE_MOVES, ["g1f3"])).toEqual([
			"b8c6",
			"f1b5",
			"a7a6",
			"b5a4",
			"g8f6",
			"e1g1",
		]);
	});
});

describe("storedContinuation", () => {
	test("002 US7.3 review.continuation: the line's end gives tailPv; with no checks the pv after the best move", () => {
		expect(
			storedContinuation(THREE_MOVES, ["g1f3", "b8c6", "f1b5", "a7a6", "b5a4"]),
		).toEqual(["g8f6", "e1g1"]);
		expect(storedContinuation(MATE_AT_TWO, ["e3e8", "d8e8", "e2e8"])).toEqual(
			[],
		);
		expect(storedContinuation(NO_CHECKS, ["g1f3"])).toEqual([
			"b8c6",
			"f1b5",
			"a7a6",
			"b5a4",
			"g8f6",
		]);
	});

	test("002 US7.3 review.continuation: a final position off the stored lines asks the device engine", () => {
		expect(storedContinuation(THREE_MOVES, ["f1c4", "g8f6", "g1f3"])).toBe(
			null,
		);
		expect(storedContinuation(NO_CHECKS, ["f1c4"])).toBe(null);
		expect(storedContinuation(THREE_MOVES, [])).toBe(null);
	});

	test("002 US7.3 review.continuation: a transposition onto the line's end still gets tailPv", () => {
		expect(
			storedContinuation(THREE_MOVES, ["f1b5", "b8c6", "g1f3", "a7a6", "b5a4"]),
		).toEqual(["g8f6", "e1g1"]);
	});
});
