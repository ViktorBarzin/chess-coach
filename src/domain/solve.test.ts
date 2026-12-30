import { describe, expect, test } from "bun:test";
import {
	attemptFields,
	gradeDrill,
	hintMove,
	judgeMistake,
	judgePuzzleStep,
} from "./solve";
import type {
	Attempt,
	ComboAttempt,
	Grade,
	HintStep,
	MoveScore,
	PuzzleInfo,
} from "./training-types";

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
		expect(v).toMatchObject({ right: true, best: false, bestUci: "e2e4" });
		const w = judgeMistake(
			[cp("e2e4", cpFor(70)), cp("d2d4", cpFor(65))],
			"d2d4",
			"white",
		);
		expect(w).toMatchObject({ right: true, best: false });
	});

	test("002 US1.3 solve.within-5-points: the best move is right and best", () => {
		const evals = [cp("e2e4", 40), cp("d2d4", 35), cp("a2a3", -200)];
		expect(judgeMistake(evals, "e2e4", "white")).toEqual({
			right: true,
			best: true,
			bestUci: "e2e4",
			gap: 0,
		});
	});

	test("002 US1.3 solve.within-5-points: Black's side, scores stored from White's side", () => {
		// For Black, -150 cp is better than -100 cp.
		const evals = [cp("e7e5", -150), cp("d7d5", -130), cp("h7h5", 200)];
		expect(judgeMistake(evals, "e7e5", "black")).toMatchObject({
			best: true,
			bestUci: "e7e5",
		});
		expect(judgeMistake(evals, "d7d5", "black")).toMatchObject({
			right: true,
			best: false,
		});
		expect(judgeMistake(evals, "h7h5", "black")).toMatchObject({
			right: false,
			best: false,
		});
	});

	test("002 US1.4 solve.within-5-points: a move 5.1 points below the best does not Solve", () => {
		const v = judgeMistake(
			[cp("e2e4", cpFor(50)), cp("d2d4", cpFor(44.9))],
			"d2d4",
			"white",
		);
		expect(v.gap).toBeCloseTo(5.1, 9);
		expect(v).toMatchObject({ right: false, best: false, bestUci: "e2e4" });
		const w = judgeMistake(
			[cp("e2e4", cpFor(70)), cp("d2d4", cpFor(64.9))],
			"d2d4",
			"white",
		);
		expect(w.right).toBe(false);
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
			right: true,
			best: true,
			bestUci: "h5f7",
		});
		expect(judgeMistake(evals, "h5h7", "white")).toMatchObject({
			right: true,
			best: false,
		});
		expect(judgeMistake(evals, "a2a3", "white").right).toBe(false);
		expect(judgeMistake(evals, "g1f1", "white").right).toBe(false);
		// mate = 0 after the move: it delivers mate, the best there is.
		const black = [mate("d8h4", 0), mate("d8d4", -3)];
		expect(judgeMistake(black, "d8h4", "black")).toMatchObject({
			best: true,
			bestUci: "d8h4",
		});
		expect(judgeMistake(black, "d8d4", "black")).toMatchObject({
			right: true,
			best: false,
		});
	});

	test("002 US1.3 solve.within-5-points: castling given as king onto rook is the castling move", () => {
		const evals = [cp("e1g1", 60), cp("d2d4", 20)];
		expect(judgeMistake(evals, "e1h1", "white")).toMatchObject({
			best: true,
			bestUci: "e1g1",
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

	test("002 US3.2 solve.puzzle-moves: the solution move on the last step is found", () => {
		expect(judgePuzzleStep(mateInOne, 1, "a1a8", afterD6)).toBe("found");
	});

	test("002 US3.2 solve.puzzle-moves: another mate in one on the last move is also found", () => {
		expect(judgePuzzleStep(mateInOne, 1, "b1b8", afterD6)).toBe("found");
	});

	test("002 US3.2 solve.puzzle-moves: a move off the solution is wrong", () => {
		expect(judgePuzzleStep(mateInOne, 1, "a1a7", afterD6)).toBe("wrong");
		expect(judgePuzzleStep(mateInOne, 1, "g1f2", afterD6)).toBe("wrong");
	});

	test("002 US3.2 solve.puzzle-moves: each Player move must be found; a mate before the last step does not count", () => {
		const longer: PuzzleInfo = {
			...mateInOne,
			moves: ["d7d6", "b1b2", "d6d5", "a1a8"],
		};
		expect(judgePuzzleStep(longer, 1, "b1b2", afterD6)).toBe("continue");
		expect(judgePuzzleStep(longer, 1, "a1a8", afterD6)).toBe("wrong");
		const atLast = "7k/6pp/8/3p4/8/8/1R6/R5K1 w - - 0 2";
		expect(judgePuzzleStep(longer, 3, "a1a8", atLast)).toBe("found");
		expect(judgePuzzleStep(longer, 3, "b2b8", atLast)).toBe("found");
	});

	test("002 US3.2 solve.puzzle-moves: an opponent's index is not a Player step", () => {
		expect(() => judgePuzzleStep(mateInOne, 0, "d7d6", fen)).toThrow();
		expect(() => judgePuzzleStep(mateInOne, 3, "a1a8", afterD6)).toThrow();
	});
});

describe("gradeDrill", () => {
	/** Every Attempt: 2^4 flags, 3 Hint counts, 3 play-out outcomes. */
	function every(): Attempt[] {
		const out: Attempt[] = [];
		for (const wrongTry of [false, true])
			for (const shown of [false, true])
				for (const timedOut of [false, true])
					for (const best of [false, true])
						for (const hints of [0, 1, 2] as HintStep[])
							for (const playout of [undefined, "reached", "failed"] as const)
								out.push({ wrongTry, shown, timedOut, best, hints, playout });
		return out;
	}

	/** The rule as the spec states it, written out apart from the code. */
	function expected(a: Attempt): Grade {
		const notSolved =
			a.wrongTry || a.shown || a.timedOut || a.playout === "failed";
		if (notSolved) return "again";
		if (a.hints > 0 || !a.best) return "hard";
		return "good";
	}

	test("002 US1.14 schedule.grades-tries: the right move after a Hint with no wrong Try is Solved as Hard; with no Hint and the best move Good", () => {
		const base: Attempt = {
			wrongTry: false,
			shown: false,
			timedOut: false,
			hints: 0,
			best: true,
		};
		expect(gradeDrill(base)).toEqual({ solved: true, grade: "good" });
		expect(gradeDrill({ ...base, hints: 1 })).toEqual({
			solved: true,
			grade: "hard",
		});
		expect(gradeDrill({ ...base, hints: 2 })).toEqual({
			solved: true,
			grade: "hard",
		});
		expect(gradeDrill({ ...base, best: false })).toEqual({
			solved: true,
			grade: "hard",
		});
		expect(gradeDrill({ ...base, hints: 1, playout: "reached" })).toEqual({
			solved: true,
			grade: "hard",
		});
	});

	test("002 US1.15 solve.first-try: a wrong first Try, Show answer, clock zero or a failed play-out is Again, whatever came after", () => {
		const base: Attempt = {
			wrongTry: false,
			shown: false,
			timedOut: false,
			hints: 0,
			best: true,
		};
		for (const a of [
			{ ...base, wrongTry: true },
			{ ...base, wrongTry: true, hints: 2 as const },
			{ ...base, wrongTry: true, shown: true },
			{ ...base, shown: true },
			{ ...base, timedOut: true },
			{ ...base, playout: "failed" as const },
		])
			expect(gradeDrill(a)).toEqual({ solved: false, grade: "again" });
	});

	test("002 US1.14 US1.15 schedule.grades-tries: the table over every combination", () => {
		const all = every();
		expect(all).toHaveLength(2 ** 4 * 3 * 3);
		for (const a of all) {
			const grade = expected(a);
			expect({ a, ...gradeDrill(a) }).toEqual({
				a,
				grade,
				solved: grade !== "again",
			});
		}
	});

	/** Every ComboAttempt: no slip, or each slip at each later move, for each length and line. */
	function everyCombo(): ComboAttempt[] {
		const out: ComboAttempt[] = [];
		for (const asked of [2, 3] as const)
			for (const offLine of [false, true]) {
				out.push({ asked, slipAt: null, slip: null, offLine });
				for (const slipAt of [2, 3] as const)
					for (const slip of ["wrong", "hint", "shown", "clock"] as const)
						if (slipAt <= asked || offLine)
							out.push({ asked, slipAt, slip, offLine });
			}
		return out;
	}

	test("002 US6.4 US6.5 US6.6 US6.7 combo.grade: the table over every first move and every Combination", () => {
		const combos = everyCombo();
		let checked = 0;
		for (const first of every())
			for (const combo of combos) {
				const a: Attempt = { ...first, combo };
				const firstGrade = expected(first);
				const grade: Grade =
					firstGrade === "again"
						? "again"
						: combo.slipAt !== null
							? "hard"
							: firstGrade;
				const solved =
					grade !== "again" &&
					combo.slip !== "wrong" &&
					combo.slip !== "shown" &&
					combo.slip !== "clock";
				expect({ a, ...gradeDrill(a) }).toEqual({ a, grade, solved });
				checked++;
			}
		expect(checked).toBe(every().length * combos.length);
	});

	test("002 US6.12 combo.clock-whole: the clock at zero at a later move is Hard and not Solved", () => {
		const first: Attempt = {
			wrongTry: false,
			shown: false,
			timedOut: false,
			hints: 0,
			best: true,
		};
		expect(
			gradeDrill({
				...first,
				combo: { asked: 3, slipAt: 2, slip: "clock", offLine: false },
			}),
		).toEqual({ solved: false, grade: "hard" });
	});

	test("002 US6.4 answer.combination: attemptFields records the Combination only when there was one", () => {
		const none: Attempt = {
			wrongTry: false,
			shown: false,
			timedOut: false,
			hints: 0,
			best: true,
		};
		const combo: ComboAttempt = {
			asked: 3,
			slipAt: 2,
			slip: "hint",
			offLine: true,
		};
		expect(attemptFields(none)).toEqual({});
		expect("combo" in attemptFields(none)).toBe(false);
		expect(attemptFields({ ...none, combo })).toEqual({ combo });
	});

	test("002 US1.15 answer.records: attemptFields writes only the fields that are set, so an Answer without them is unchanged", () => {
		const none: Attempt = {
			wrongTry: false,
			shown: false,
			timedOut: false,
			hints: 0,
			best: true,
		};
		expect(attemptFields(none)).toEqual({});
		expect(
			attemptFields({
				...none,
				wrongTry: true,
				shown: true,
				timedOut: true,
				hints: 2,
			}),
		).toEqual({ wrongTry: true, shown: true, timedOut: true, hints: 2 });
	});
});

describe("hintMove", () => {
	const puzzle: PuzzleInfo = {
		id: "e2eMate3",
		fen: "r4rk1/pp3Npp/2p5/q7/8/1Q6/PPP2PPP/R3R1K1 b - - 0 1",
		moves: ["a5b6", "f7h6", "g8h8", "b3g8", "f8g8", "h6f7"],
		rating: 1600,
		themes: ["smotheredMate"],
	};

	test("002 US1.10 solve.hint: a Mistake Drill's Hint is the engine's best move", () => {
		expect(hintMove({ kind: "mistake", best: "d1d8" }, 0)).toEqual({
			from: "d1",
			to: "d8",
		});
		expect(hintMove({ kind: "mistake", best: "a7a8q" }, 0)).toEqual({
			from: "a7",
			to: "a8",
		});
	});

	test("002 US6.7 combo.hint: a Combination step's Hint is the move given to it", () => {
		expect(hintMove({ kind: "move", uci: "b5a4" }, 2)).toEqual({
			from: "b5",
			to: "a4",
		});
	});

	test("002 US1.10 solve.hint: a Puzzle Drill's Hint is the solution's move at the step to find", () => {
		const source = { kind: "puzzle", puzzle } as const;
		expect(hintMove(source, 0)).toEqual({ from: "f7", to: "h6" });
		expect(hintMove(source, 1)).toEqual({ from: "b3", to: "g8" });
		expect(hintMove(source, 2)).toEqual({ from: "h6", to: "f7" });
		expect(() => hintMove(source, 3)).toThrow();
	});
});
