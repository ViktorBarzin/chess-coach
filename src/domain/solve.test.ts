import { describe, expect, test } from "bun:test";
import { judgeMistake, judgePuzzleStep } from "./solve";
import type { MoveScore, PuzzleInfo } from "./training-types";

const K = 0.00368208;
/** The White-side cp whose win chance for White is `w` points. */
function cpFor(w: number): number {
	return -Math.log(2 / (1 + (w - 50) / 50) - 1) / K;
}
const cp = (uci: string, value: number): MoveScore => ({
	uci,
	cp: value,
	mate: null,
});
const mate = (uci: string, value: number): MoveScore => ({
	uci,
	cp: null,
	mate: value,
});

describe("judgeMistake", () => {
	test("002 US1.3 solve.within-5-points: a move exactly 5.0 points below the best Solves", () => {
		const evals = [
			cp("e2e4", cpFor(50)),
			cp("d2d4", cpFor(45)),
			cp("a2a3", cpFor(30)),
		];
		const v = judgeMistake(evals, "d2d4", "white");
		expect(v.gap).toBeCloseTo(5, 9);
		expect(v).toMatchObject({ solved: true, grade: "hard", best: "e2e4" });
		const w = judgeMistake(
			[cp("e2e4", cpFor(70)), cp("d2d4", cpFor(65))],
			"d2d4",
			"white",
		);
		expect(w).toMatchObject({ solved: true, grade: "hard" });
	});

	test("002 US1.3 schedule.grades: the best move Solves with grade good", () => {
		const evals = [cp("e2e4", 40), cp("d2d4", 35), cp("a2a3", -200)];
		expect(judgeMistake(evals, "e2e4", "white")).toEqual({
			solved: true,
			grade: "good",
			best: "e2e4",
			gap: 0,
		});
	});

	test("002 US1.3 solve.within-5-points: Black's side, scores stored from White's side", () => {
		// For Black, -150 cp is better than -100 cp.
		const evals = [cp("e7e5", -150), cp("d7d5", -130), cp("h7h5", 200)];
		expect(judgeMistake(evals, "e7e5", "black")).toMatchObject({
			grade: "good",
			best: "e7e5",
		});
		expect(judgeMistake(evals, "d7d5", "black")).toMatchObject({
			solved: true,
			grade: "hard",
		});
		expect(judgeMistake(evals, "h7h5", "black")).toMatchObject({
			solved: false,
			grade: "again",
		});
	});

	test("002 US1.4 solve.within-5-points: a move 5.1 points below the best does not Solve", () => {
		const v = judgeMistake(
			[cp("e2e4", cpFor(50)), cp("d2d4", cpFor(44.9))],
			"d2d4",
			"white",
		);
		expect(v.gap).toBeCloseTo(5.1, 9);
		expect(v).toMatchObject({ solved: false, grade: "again", best: "e2e4" });
		const w = judgeMistake(
			[cp("e2e4", cpFor(70)), cp("d2d4", cpFor(64.9))],
			"d2d4",
			"white",
		);
		expect(w.solved).toBe(false);
	});

	test("002 US1.4 solve.within-5-points: mate scores; keeping a forced mate Solves, dropping it does not", () => {
		// White mates in 2 with the best move; a slower mate keeps the win.
		const evals = [
			mate("h5f7", 2),
			mate("h5h7", 5),
			cp("a2a3", 300),
			mate("g1f1", -3),
		];
		expect(judgeMistake(evals, "h5f7", "white")).toMatchObject({
			solved: true,
			grade: "good",
			best: "h5f7",
		});
		expect(judgeMistake(evals, "h5h7", "white")).toMatchObject({
			solved: true,
			grade: "hard",
		});
		expect(judgeMistake(evals, "a2a3", "white")).toMatchObject({
			solved: false,
			grade: "again",
		});
		expect(judgeMistake(evals, "g1f1", "white").solved).toBe(false);
		// mate = 0 after the move: it delivers mate, the best there is.
		const black = [mate("d8h4", 0), mate("d8d4", -3)];
		expect(judgeMistake(black, "d8h4", "black")).toMatchObject({
			grade: "good",
			best: "d8h4",
		});
		expect(judgeMistake(black, "d8d4", "black").grade).toBe("hard");
	});

	test("002 US1.3 solve.within-5-points: castling given as king onto rook is the castling move", () => {
		const evals = [cp("e1g1", 60), cp("d2d4", 20)];
		expect(judgeMistake(evals, "e1h1", "white")).toMatchObject({
			grade: "good",
			best: "e1g1",
		});
	});
});

describe("judgePuzzleStep", () => {
	// Black plays d7d6; White mates on the back rank with either rook.
	const fen = "7k/3p2pp/8/8/8/8/8/RR4K1 b - - 0 1";
	const afterD6 = "7k/6pp/3p4/8/8/8/8/RR4K1 w - - 0 1";
	const mateInOne: PuzzleInfo = {
		id: "Zz001",
		fen,
		moves: ["d7d6", "a1a8"],
		rating: 1200,
		themes: ["mateIn1", "endgame"],
	};

	test("002 US3.2 solve.puzzle-moves: the solution move on the last step Solves", () => {
		expect(judgePuzzleStep(mateInOne, 1, "a1a8", afterD6)).toBe("solved");
	});

	test("002 US3.2 solve.puzzle-moves: another mate in one on the last move also Solves", () => {
		expect(judgePuzzleStep(mateInOne, 1, "b1b8", afterD6)).toBe("solved");
	});

	test("002 US3.2 solve.puzzle-moves: a move off the solution fails", () => {
		expect(judgePuzzleStep(mateInOne, 1, "a1a7", afterD6)).toBe("failed");
		expect(judgePuzzleStep(mateInOne, 1, "g1f2", afterD6)).toBe("failed");
	});

	test("002 US3.2 solve.puzzle-moves: each Player move must be found; a mate before the last step does not count", () => {
		const longer: PuzzleInfo = {
			...mateInOne,
			moves: ["d7d6", "b1b2", "d6d5", "a1a8"],
		};
		expect(judgePuzzleStep(longer, 1, "b1b2", afterD6)).toBe("continue");
		expect(judgePuzzleStep(longer, 1, "a1a8", afterD6)).toBe("failed");
		const atLast = "7k/6pp/8/3p4/8/8/1R6/R5K1 w - - 0 2";
		expect(judgePuzzleStep(longer, 3, "a1a8", atLast)).toBe("solved");
		expect(judgePuzzleStep(longer, 3, "b2b8", atLast)).toBe("solved");
	});

	test("002 US3.2 solve.puzzle-moves: an opponent's index is not a Player step", () => {
		expect(() => judgePuzzleStep(mateInOne, 0, "d7d6", fen)).toThrow();
		expect(() => judgePuzzleStep(mateInOne, 3, "a1a8", afterD6)).toThrow();
	});
});
