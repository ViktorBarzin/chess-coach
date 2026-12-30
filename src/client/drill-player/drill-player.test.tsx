import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Chess } from "chess.js";
import {
	after,
	MATE_AT_TWO,
	NO_CHECKS,
	THREE_MOVES,
} from "#/domain/__fixtures__/combination";
import type {
	AnswerPayload,
	MoveScore,
	PuzzleInfo,
} from "#/domain/training-types";
import {
	CLOCK_MS,
	COMBO_HARD_REASON,
	PLAYOUT_MAX_MOVES,
	RUSHED_WAIT_MS,
} from "#/domain/training-types";
import type { Candidate, Score } from "#/domain/types";
import type { MistakeDrillView } from "#/lib/views";
import { EngineProvider } from "../engine/context";
import type { Engine } from "../engine/engine";
import {
	DrillPlayer,
	type PlayableDrill,
	PUZZLE_INTRO_MS,
	PUZZLE_REPLY_MS,
	TAKE_BACK_MS,
	WRONG_TRY_MESSAGE,
} from "./index";
import { linePositions } from "./moves";

const BACK_RANK = "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1";

function mistake(over: Partial<MistakeDrillView> = {}): MistakeDrillView {
	return {
		id: "m:g1:30",
		gameId: "g1",
		ply: 30,
		url: "https://www.chess.com/game/live/123",
		endTime: "2026-12-20T10:00:00.000Z",
		colour: "white",
		fen: BACK_RANK,
		played: "g1f1",
		best: "d1d8",
		pv: ["d1d8"],
		moveEvals: [
			ev("d1d8", null, 1),
			ev("d1e1", 800),
			ev("g1f1", 0),
			ev("h2h3", 20),
		],
		winBefore: 97,
		phase: "endgame",
		area: "endgame",
		tags: [],
		...over,
	};
}

function ev(uci: string, cp: number | null, mate: number | null = null) {
	return { uci, cp, mate } satisfies MoveScore;
}

/**
 * BACK_RANK with a stored line that starts with a quiet move, g3 then Rd8#,
 * and move scores that put that move on top, so the line plays in full.
 */
const QUIET_LINE = {
	best: "g2g3",
	pv: ["g2g3", "g8h8", "d1d8"],
	moveEvals: [
		ev("g2g3", null, 2),
		ev("d1e1", 800),
		ev("g1f1", 0),
		ev("h2h3", 20),
	],
} satisfies Partial<MistakeDrillView>;

/** Black to move: Black plays a7a6, White mates with Rd8+ Rxd8 Rxe8#. */
const PUZZLE: PuzzleInfo = {
	id: "abc12",
	fen: "2r3k1/p4ppp/8/8/8/8/5PPP/3RR1K1 b - - 0 1",
	moves: ["a7a6", "d1d8", "c8d8", "e1e8"],
	rating: 1500,
	themes: ["backRankMate", "mateIn2"],
};

/**
 * Three Player moves: Nh6+ (double check), Qg8+ (queen sacrifice), Nf7#
 * (smothered mate). Black's first move is the app's.
 */
const MATE3: PuzzleInfo = {
	id: "e2eMate3",
	fen: "r4rk1/pp3Npp/2p5/q7/8/1Q6/PPP2PPP/R3R1K1 b - - 0 1",
	moves: ["a5b6", "f7h6", "g8h8", "b3g8", "f8g8", "h6f7"],
	rating: 1600,
	themes: ["smotheredMate", "mateIn3"],
};
/** MATE3's positions: [0] the puzzle FEN, [1] the Player's start, ... */
const MATE3_AT = linePositions(MATE3.fen, MATE3.moves);
const mate3Drill: PlayableDrill = {
	kind: "puzzle",
	id: "p:e2eMate3",
	puzzle: MATE3,
};

/** An engine that replies and judges from scripts, and checks every move is legal. */
function fakeEngine(script: {
	replies?: string[];
	scores?: Score[];
	analyses?: { move: string | null; pv: string[]; score: Score }[];
}) {
	const replies = [...(script.replies ?? [])];
	const scores = [...(script.scores ?? [])];
	const analyses = [...(script.analyses ?? [])];
	const calls: string[] = [];
	const engine: Engine = {
		async bestMove(fen, movetimeMs) {
			calls.push(`bestMove ${movetimeMs}`);
			const move = replies.shift() ?? null;
			if (move)
				new Chess(fen).move({ from: move.slice(0, 2), to: move.slice(2, 4) });
			return move;
		},
		async evaluate(_fen, nodes) {
			calls.push(`evaluate ${nodes}`);
			const score = scores.shift();
			if (!score) throw new Error("the script has no score left");
			return score;
		},
		async analyse(fen, nodes) {
			calls.push(`analyse ${nodes}`);
			const analysis = analyses.shift();
			if (!analysis) throw new Error("the script has no analysis left");
			if (analysis.move)
				new Chess(fen).move({
					from: analysis.move.slice(0, 2),
					to: analysis.move.slice(2, 4),
				});
			return analysis;
		},
		dispose() {},
	};
	return { engine, calls };
}

function setup(
	drill: PlayableDrill,
	{
		focus = null,
		engine = fakeEngine({}).engine,
	}: { focus?: Candidate | null; engine?: Engine } = {},
) {
	const answers: AnswerPayload[] = [];
	const next = jest.fn();
	const view = render(
		<EngineProvider engine={() => engine}>
			<DrillPlayer
				drill={drill}
				focus={focus}
				winningLine={80}
				onAnswer={(a) => answers.push(a)}
				onNext={next}
			/>
		</EngineProvider>,
	);
	return { answers, next, view };
}

function mistakeDrill(over: Partial<MistakeDrillView> = {}): PlayableDrill {
	const m = mistake(over);
	return { kind: "mistake", id: m.id, mistake: m };
}

const puzzleDrill: PlayableDrill = {
	kind: "puzzle",
	id: "p:abc12",
	puzzle: PUZZLE,
};

function square(name: string): Element {
	const el = document.querySelector(`[data-square="${name}"]`);
	if (!el) throw new Error(`no square ${name}`);
	return el;
}

/** Tap from, then tap to, as a phone or an e2e click does. */
function tap(uci: string) {
	act(() => {
		fireEvent.click(square(uci.slice(0, 2)));
	});
	act(() => {
		fireEvent.click(square(uci.slice(2, 4)));
	});
}

function advance(ms: number) {
	act(() => {
		jest.advanceTimersByTime(ms);
	});
}

/** Lets resolved engine promises run their callbacks. */
async function flush() {
	await act(async () => {
		for (let i = 0; i < 5; i++) await Promise.resolve();
	});
}

function board() {
	return screen.getByTestId("drill-board");
}

beforeEach(() => {
	jest.useFakeTimers();
});
afterEach(() => {
	jest.useRealTimers();
});

describe("Mistake Drill", () => {
	test("002 US1.2 drill.mistake-board: the position before the Mistake, from the Player's side, Player to move", () => {
		const { view } = setup(mistakeDrill());
		expect(board()).toHaveAttribute("data-orientation", "white");
		expect(board()).toHaveAttribute("data-fen", BACK_RANK);

		const blackFen = "3r2k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1";
		view.unmount();
		setup(
			mistakeDrill({
				colour: "black",
				fen: blackFen,
				best: "d8d1",
				pv: ["d8d1"],
				played: "g8f8",
				moveEvals: [ev("d8d1", null, -1), ev("g8f8", 0)],
			}),
		);
		expect(board()).toHaveAttribute("data-orientation", "black");
		expect(board()).toHaveAttribute("data-fen", blackFen);
		expect(new Chess(blackFen).turn()).toBe("b");
	});

	test("002 US1.3 solve.within-5-points: the best move by tap Solves it, grade good, verdict within the move", () => {
		const { answers } = setup(mistakeDrill());
		advance(1200);
		tap("d1d8");
		expect(answers).toHaveLength(1);
		expect(answers[0]).toMatchObject({
			drillId: "m:g1:30",
			moves: ["d1d8"],
			ms: 1200,
			solved: true,
			grade: "good",
			rule: "none",
		});
		expect(screen.getByTestId("drill-verdict")).toHaveAttribute(
			"data-solved",
			"true",
		);
		expect(screen.getByTestId("drill-verdict")).toHaveTextContent("Solved");
	});

	test("002 US1.3 solve.within-5-points: another move within 5 points Solves it as hard", () => {
		const { answers } = setup(mistakeDrill());
		tap("d1e1");
		expect(answers[0]).toMatchObject({ solved: true, grade: "hard" });
	});

	test("002 US1.4 solve.first-try: a first Try more than 5 points worse is not Solved, even when a later Try finds the best move", () => {
		const { answers } = setup(mistakeDrill());
		tap("h2h3");
		expect(answers).toHaveLength(1);
		expect(answers[0]).toMatchObject({
			moves: ["h2h3"],
			solved: false,
			grade: "again",
			wrongTry: true,
		});
		advance(TAKE_BACK_MS);
		tap("d1d8");
		expect(answers).toHaveLength(1);
		expect(screen.getByTestId("drill-verdict")).toHaveTextContent("Not solved");
		expect(screen.getByTestId("drill-verdict-reason")).toHaveTextContent(
			"Your first Try was not the best move, so this counts as Not solved.",
		);
	});

	test("002 US1.10 solve.hint solve.within-5-points: when the stored best line starts with another move, the Hint marks the judged best move, which Solves it and starts the line", () => {
		// The position's own best (pv, best) is Re1; the move scores put Rd8# on top.
		const { answers } = setup(
			mistakeDrill({ best: "d1e1", pv: ["d1e1", "h7h6"] }),
		);
		fireEvent.click(screen.getByTestId("drill-hint"));
		fireEvent.click(screen.getByTestId("drill-hint"));
		expect(board()).toHaveAttribute("data-hint-from", "d1");
		expect(board()).toHaveAttribute("data-hint-to", "d8");
		tap("d1d8");
		expect(answers[0]).toMatchObject({ solved: true, grade: "hard", hints: 2 });
		expect(board()).toHaveAttribute("data-last-move", "d1d8");
	});

	test("002 US1.17 review.at-end drill.game-context solve.no-explanations: a right move with no Combination ends in the Review at the position after it, with the Game's move and its link, and nothing moves by itself", () => {
		setup(mistakeDrill(QUIET_LINE));
		tap("g2g3");
		const after = board().getAttribute("data-fen") ?? "";
		expect(after).toStartWith("6k1/5ppp/8/8/8/6P1/");
		expect(screen.getByTestId("drill-verdict")).toHaveTextContent("Solved");
		expect(screen.getByTestId("drill-grade")).toHaveAttribute(
			"data-grade",
			"good",
		);
		// The move list holds the move played, then the stored line after it.
		const chips = screen
			.getAllByTestId("review-move")
			.map((c) => c.textContent);
		expect(chips).toEqual(["g3", "Kh8", "Rd8#"]);
		expect(screen.getAllByTestId("review-move")[0]).toHaveAttribute(
			"aria-current",
			"step",
		);
		advance(10_000);
		expect(board()).toHaveAttribute("data-fen", after);
		expect(screen.getByTestId("drill-game-move")).toHaveAttribute(
			"data-uci",
			"g1f1",
		);
		expect(screen.getByTestId("drill-game-move")).toHaveTextContent("Kf1");
		expect(screen.getByTestId("drill-game-link")).toHaveAttribute(
			"href",
			"https://www.chess.com/game/live/123",
		);
		expect(screen.queryByTestId("drill-best-named")).toBeNull();
		const text = screen.getByTestId("drill-player").textContent ?? "";
		expect(text).not.toMatch(/because|explanation|threat/i);
	});

	test("002 US1.17 review.best-named: another right first move ends Solved, and the verdict names the engine's best move", () => {
		const { answers } = setup(mistakeDrill());
		tap("d1e1");
		expect(answers[0]).toMatchObject({ solved: true, grade: "hard" });
		expect(board().getAttribute("data-fen")).toStartWith(
			"6k1/5ppp/8/8/8/8/5PPP/4R1K1",
		);
		expect(screen.getByTestId("drill-best-named")).toHaveAttribute(
			"data-uci",
			"d1d8",
		);
		expect(screen.getByTestId("drill-best-named")).toHaveTextContent("Rd8#");
	});

	test("002 US1.9 solve.wrong-try answer.when-final: a wrong Try is taken back with the message and no line; its Again Answer is saved at once, and only once", () => {
		const { answers } = setup(mistakeDrill({ pv: ["d1d8"] }));
		advance(700);
		tap("h2h3");
		// The move shows for about one frame, the message at once.
		expect(screen.getByTestId("drill-try-message")).toHaveTextContent(
			WRONG_TRY_MESSAGE,
		);
		expect(answers).toEqual([
			{
				drillId: "m:g1:30",
				moves: ["h2h3"],
				ms: 700,
				solved: false,
				grade: "again",
				rule: "none",
				wrongTry: true,
			},
		]);
		advance(TAKE_BACK_MS);
		expect(board()).toHaveAttribute("data-fen", BACK_RANK);
		expect(screen.queryByTestId("drill-verdict")).toBeNull();
		expect(screen.queryByTestId("review-moves")).toBeNull();
		// More wrong Tries write nothing; the Drill stays on the board.
		tap("h2h3");
		advance(TAKE_BACK_MS);
		tap("g1f1");
		advance(TAKE_BACK_MS);
		expect(answers).toHaveLength(1);
		expect(board()).toHaveAttribute("data-fen", BACK_RANK);
		expect(screen.queryByTestId("drill-next")).toBeNull();
	});

	test("002 US1.10 solve.hint: the first Hint marks the piece, the second also its target square", () => {
		setup(mistakeDrill());
		expect(board()).toHaveAttribute("data-hint-from", "");
		fireEvent.click(screen.getByTestId("drill-hint"));
		expect(board()).toHaveAttribute("data-hint-from", "d1");
		expect(board()).toHaveAttribute("data-hint-to", "");
		fireEvent.click(screen.getByTestId("drill-hint"));
		expect(board()).toHaveAttribute("data-hint-from", "d1");
		expect(board()).toHaveAttribute("data-hint-to", "d8");
		expect(screen.getByTestId("drill-hint")).toBeDisabled();
	});

	test("002 US1.16 solve.show-answer review.at-end: Show answer at the first move plays the engine's best move from the board, ends not Solved, and the Review opens after it", () => {
		const { answers } = setup(mistakeDrill(QUIET_LINE));
		fireEvent.click(screen.getByTestId("drill-show-answer"));
		expect(answers).toHaveLength(1);
		expect(answers[0]).toMatchObject({
			moves: [],
			solved: false,
			grade: "again",
			shown: true,
		});
		expect(answers[0]?.wrongTry).toBeUndefined();
		expect(screen.getByTestId("drill-verdict")).toHaveTextContent("Not solved");
		expect(board()).toHaveAttribute("data-last-move", "g2g3");
		expect(board().getAttribute("data-fen")).toStartWith("6k1/5ppp/8/8/8/6P1/");
		advance(10_000);
		expect(board().getAttribute("data-fen")).toStartWith("6k1/5ppp/8/8/8/6P1/");
		expect(screen.getByTestId("drill-game-move")).toBeInTheDocument();
		expect(screen.getByTestId("drill-next")).toBeInTheDocument();
	});

	test("002 US1.14 schedule.grades-tries: the best move after a Hint with no wrong Try is Solved, graded Hard", () => {
		const { answers } = setup(mistakeDrill());
		fireEvent.click(screen.getByTestId("drill-hint"));
		fireEvent.click(screen.getByTestId("drill-hint"));
		tap("d1d8");
		expect(answers).toHaveLength(1);
		expect(answers[0]).toMatchObject({
			moves: ["d1d8"],
			solved: true,
			grade: "hard",
			hints: 2,
		});
		expect(screen.getByTestId("drill-verdict")).toHaveTextContent("Solved");
	});

	test("002 US1.15 solve.first-try answer.one-per-showing: after a wrong first Try, a Hint and the right move keep the one Answer at Again", () => {
		const { answers } = setup(mistakeDrill());
		tap("h2h3");
		advance(TAKE_BACK_MS);
		fireEvent.click(screen.getByTestId("drill-hint"));
		expect(board()).toHaveAttribute("data-hint-from", "d1");
		tap("d1d8");
		expect(answers).toHaveLength(1);
		expect(answers[0]).toMatchObject({ grade: "again", wrongTry: true });
		expect(answers[0]?.hints).toBeUndefined();
		expect(screen.getByTestId("drill-verdict")).toHaveAttribute(
			"data-solved",
			"false",
		);
		// The Drill ends in its Review, then Next.
		expect(screen.getByTestId("review-moves")).toBeInTheDocument();
		expect(screen.getByTestId("drill-next")).toBeInTheDocument();
	});

	test("002 US1.15 solve.first-try: after a wrong first Try, Show answer adds no second Answer", () => {
		const { answers } = setup(mistakeDrill());
		tap("h2h3");
		advance(TAKE_BACK_MS);
		fireEvent.click(screen.getByTestId("drill-show-answer"));
		expect(answers).toHaveLength(1);
		expect(answers[0]?.shown).toBeUndefined();
		expect(screen.getByTestId("drill-verdict")).toHaveTextContent("Not solved");
	});

	test("a tap on an empty or enemy square does not move, and a second Answer is never sent", () => {
		const { answers, next } = setup(mistakeDrill());
		tap("e4e5");
		tap("g8g7");
		expect(answers).toHaveLength(0);
		tap("d1d8");
		tap("d8d7");
		expect(answers).toHaveLength(1);
		fireEvent.click(screen.getByTestId("drill-next"));
		expect(next).toHaveBeenCalledTimes(1);
	});

	test("a promotion opens the chooser and the chosen piece is the move", () => {
		const fen = "8/P5k1/8/8/8/8/6K1/8 w - - 0 1";
		const { answers } = setup(
			mistakeDrill({
				fen,
				best: "a7a8q",
				pv: ["a7a8q"],
				played: "g2f3",
				moveEvals: [
					ev("a7a8q", 900),
					ev("a7a8r", 850),
					ev("a7a8b", 300),
					ev("a7a8n", 300),
					ev("g2f3", 0),
				],
			}),
		);
		tap("a7a8");
		expect(answers).toHaveLength(0);
		fireEvent.click(screen.getByTestId("promote-n"));
		expect(answers[0]).toMatchObject({ moves: ["a7a8n"], solved: false });
	});

	test("castling by king move", () => {
		const fen = "r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1";
		const { answers } = setup(
			mistakeDrill({
				fen,
				best: "e1g1",
				pv: ["e1g1"],
				played: "a2a3",
				moveEvals: [ev("e1g1", 30), ev("a2a3", -300)],
			}),
		);
		tap("e1g1");
		expect(answers[0]).toMatchObject({ moves: ["e1g1"], solved: true });
	});
});

describe("Puzzle Drill", () => {
	test("002 US3.2 solve.puzzle-moves: the app plays the opponent's moves; all Player moves found is Solved", () => {
		const { answers } = setup(puzzleDrill);
		expect(board()).toHaveAttribute("data-orientation", "white");
		expect(board()).toHaveAttribute("data-fen", PUZZLE.fen);
		advance(PUZZLE_INTRO_MS);
		expect(board().getAttribute("data-fen")).toStartWith("2r3k1/5ppp/p7/");
		tap("d1d8");
		expect(answers).toHaveLength(0);
		advance(PUZZLE_REPLY_MS);
		expect(board().getAttribute("data-fen")).toStartWith("3r2k1/");
		tap("e1e8");
		expect(answers[0]).toMatchObject({
			drillId: "p:abc12",
			moves: ["d1d8", "e1e8"],
			solved: true,
			grade: "good",
		});
		const chips = screen
			.getAllByTestId("review-move")
			.map((c) => c.textContent);
		expect(chips).toEqual(["Rd8+", "Rxd8", "Re8+"]);
		expect(screen.queryByTestId("review-divider")).toBeNull();
		expect(screen.queryByTestId("drill-game-move")).toBeNull();
	});

	test("002 US3.2 solve.first-try: a wrong first Try at a move is not Solved, even when the moves are then found", () => {
		const { answers } = setup(puzzleDrill);
		advance(PUZZLE_INTRO_MS);
		tap("d1d8");
		advance(PUZZLE_REPLY_MS);
		tap("g1f1");
		expect(answers).toHaveLength(1);
		expect(answers[0]).toMatchObject({
			moves: ["d1d8", "g1f1"],
			solved: false,
			grade: "again",
			wrongTry: true,
		});
		advance(TAKE_BACK_MS);
		tap("e1e8");
		expect(answers).toHaveLength(1);
		expect(screen.getByTestId("drill-verdict")).toHaveTextContent("Not solved");
	});

	test("002 US1.9 solve.wrong-try: a wrong Try at a later move goes back only to the position before it, the found moves stay", () => {
		setup(mate3Drill);
		advance(PUZZLE_INTRO_MS);
		expect(board()).toHaveAttribute("data-fen", MATE3_AT[1]);
		tap("f7h6");
		advance(PUZZLE_REPLY_MS);
		expect(board()).toHaveAttribute("data-fen", MATE3_AT[3]);
		// Qxb6 wins the queen but is not the solution's Qg8+.
		tap("b3b6");
		expect(screen.getByTestId("drill-try-message")).toHaveTextContent(
			WRONG_TRY_MESSAGE,
		);
		advance(TAKE_BACK_MS);
		expect(board()).toHaveAttribute("data-fen", MATE3_AT[3]);
		expect(screen.queryByTestId("drill-verdict")).toBeNull();
		tap("b3g8");
		advance(PUZZLE_REPLY_MS);
		expect(board()).toHaveAttribute("data-fen", MATE3_AT[5]);
		expect(screen.queryByTestId("drill-try-message")).toBeNull();
	});

	test("002 US1.10 solve.hint: a puzzle's Hint points at the solution move of the step to find, and a new step clears the marks", () => {
		setup(mate3Drill);
		advance(PUZZLE_INTRO_MS);
		fireEvent.click(screen.getByTestId("drill-hint"));
		expect(board()).toHaveAttribute("data-hint-from", "f7");
		tap("f7h6");
		// The marks go with the right Try, not with the reply after it.
		expect(board()).toHaveAttribute("data-hint-from", "");
		advance(PUZZLE_REPLY_MS);
		expect(board()).toHaveAttribute("data-hint-from", "");
		expect(screen.getByTestId("drill-hint")).toHaveAttribute("data-steps", "0");
		fireEvent.click(screen.getByTestId("drill-hint"));
		fireEvent.click(screen.getByTestId("drill-hint"));
		expect(board()).toHaveAttribute("data-hint-from", "b3");
		expect(board()).toHaveAttribute("data-hint-to", "g8");
	});

	test("002 US1.11 solve.reset: Reset mid puzzle goes back to the start, clears the marks, adds no Answer and changes no grade", () => {
		const { answers } = setup(mate3Drill);
		advance(PUZZLE_INTRO_MS);
		fireEvent.click(screen.getByTestId("drill-hint"));
		tap("f7h6");
		advance(PUZZLE_REPLY_MS);
		tap("b3g8");
		advance(PUZZLE_REPLY_MS);
		expect(board()).toHaveAttribute("data-fen", MATE3_AT[5]);
		fireEvent.click(screen.getByTestId("drill-hint"));
		expect(board()).toHaveAttribute("data-hint-from", "h6");
		fireEvent.click(screen.getByTestId("drill-reset"));
		expect(board()).toHaveAttribute("data-fen", MATE3_AT[1]);
		expect(board()).toHaveAttribute("data-hint-from", "");
		expect(answers).toHaveLength(0);
		// The puzzle plays again from its first move.
		tap("f7h6");
		advance(PUZZLE_REPLY_MS);
		tap("b3g8");
		advance(PUZZLE_REPLY_MS);
		tap("h6f7");
		expect(answers).toHaveLength(1);
		expect(answers[0]).toMatchObject({
			solved: true,
			grade: "hard",
			hints: 1,
		});
		expect(answers[0]?.wrongTry).toBeUndefined();
	});

	test("002 US1.11 answer.records: Tries replayed after Resets are recorded once per move, so many Resets cannot push the moves past the server's 64", () => {
		const { answers } = setup(mate3Drill);
		advance(PUZZLE_INTRO_MS);
		for (let i = 0; i < 3; i++) {
			tap("f7h6");
			advance(PUZZLE_REPLY_MS);
			tap("b3g8");
			advance(PUZZLE_REPLY_MS);
			fireEvent.click(screen.getByTestId("drill-reset"));
		}
		tap("f7h6");
		advance(PUZZLE_REPLY_MS);
		tap("b3g8");
		advance(PUZZLE_REPLY_MS);
		tap("h6f7");
		expect(answers).toHaveLength(1);
		expect(answers[0]?.moves).toEqual(["f7h6", "b3g8", "h6f7"]);
	});

	test("002 US1.16 solve.show-answer review.at-end: Show answer mid puzzle goes at once to the solution's last position, not Solved, and the Review opens there", () => {
		const { answers } = setup(mate3Drill);
		advance(PUZZLE_INTRO_MS);
		tap("f7h6");
		advance(PUZZLE_REPLY_MS);
		fireEvent.click(screen.getByTestId("drill-show-answer"));
		expect(answers).toEqual([
			expect.objectContaining({
				moves: ["f7h6"],
				solved: false,
				grade: "again",
				shown: true,
			}),
		]);
		const last = MATE3_AT.at(-1) as string;
		expect(board()).toHaveAttribute("data-fen", last);
		const chips = screen
			.getAllByTestId("review-move")
			.map((c) => c.textContent);
		expect(chips).toEqual(["Nh6+", "Kh8", "Qg8+", "Rxg8", "Nf7#"]);
		advance(10_000);
		expect(board()).toHaveAttribute("data-fen", last);
		// A puzzle has no continuation (`review.continuation`).
		fireEvent.click(screen.getByTestId("review-forward"));
		expect(board()).toHaveAttribute("data-fen", last);
	});

	test("002 US1.14 schedule.grades-tries: every puzzle move found at the first Try with a Hint is Solved, graded Hard", () => {
		const { answers } = setup(mate3Drill);
		advance(PUZZLE_INTRO_MS);
		tap("f7h6");
		advance(PUZZLE_REPLY_MS);
		fireEvent.click(screen.getByTestId("drill-hint"));
		tap("b3g8");
		advance(PUZZLE_REPLY_MS);
		tap("h6f7");
		expect(answers).toEqual([
			expect.objectContaining({
				moves: ["f7h6", "b3g8", "h6f7"],
				solved: true,
				grade: "hard",
				hints: 1,
			}),
		]);
	});
});

describe("Focus play rules", () => {
	test("002 US2.1 focus-rule.rushed-wait: no move for 5 seconds, with the countdown", () => {
		const { answers } = setup(mistakeDrill(), { focus: "rushed" });
		expect(screen.getByTestId("drill-countdown")).toHaveTextContent("5");
		tap("d1d8");
		expect(answers).toHaveLength(0);
		expect(board()).toHaveAttribute("data-fen", BACK_RANK);
		advance(RUSHED_WAIT_MS - 1000);
		expect(screen.getByTestId("drill-countdown")).toHaveTextContent("1");
		advance(1000);
		expect(screen.queryByTestId("drill-countdown")).toBeNull();
		tap("d1d8");
		expect(answers[0]).toMatchObject({ solved: true, rule: "rushed_wait" });
	});

	test("002 US2.1 focus-rule.rushed-wait: a Puzzle Drill waits from the moment the Player is to move", () => {
		const { answers } = setup(puzzleDrill, { focus: "rushed" });
		advance(PUZZLE_INTRO_MS);
		expect(screen.getByTestId("drill-countdown")).toHaveTextContent("5");
		advance(RUSHED_WAIT_MS - 100);
		tap("d1d8");
		advance(PUZZLE_REPLY_MS);
		expect(board().getAttribute("data-fen")).toStartWith("2r3k1/5ppp/p7/");
		advance(100);
		tap("d1d8");
		advance(PUZZLE_REPLY_MS);
		tap("e1e8");
		expect(answers[0]).toMatchObject({ solved: true, rule: "rushed_wait" });
	});

	test("002 US2.2 focus-rule.time-trouble-clock: the clock runs, and at zero the Drill is Not solved", () => {
		const { answers } = setup(mistakeDrill(), { focus: "time_trouble" });
		expect(screen.getByTestId("drill-clock")).toHaveTextContent("0:10");
		advance(4000);
		expect(screen.getByTestId("drill-clock")).toHaveTextContent("0:06");
		expect(answers).toHaveLength(0);
		advance(CLOCK_MS - 4000);
		expect(answers).toHaveLength(1);
		expect(answers[0]).toMatchObject({
			solved: false,
			grade: "again",
			rule: "clock",
			timedOut: true,
			moves: [],
		});
		expect(screen.getByTestId("drill-verdict")).toHaveTextContent("Not solved");
	});

	test("002 US2.2 focus-rule.time-trouble-clock: a move in time is judged as usual, and the clock restarts per puzzle move", () => {
		const { answers } = setup(puzzleDrill, { focus: "time_trouble" });
		advance(PUZZLE_INTRO_MS);
		advance(CLOCK_MS - 500);
		tap("d1d8");
		advance(PUZZLE_REPLY_MS);
		expect(screen.getByTestId("drill-clock")).toHaveTextContent("0:10");
		advance(CLOCK_MS - 500);
		tap("e1e8");
		expect(answers[0]).toMatchObject({ solved: true, rule: "clock" });
		expect(answers[0]?.timedOut).toBeUndefined();
	});

	/** White Ka1 Qd1 against Kh8: Qd5 keeps a won position. */
	const WON = "7k/8/8/8/8/8/8/K2Q4 w - - 0 1";
	const wonDrill = () =>
		mistakeDrill({
			fen: WON,
			best: "d1d5",
			pv: ["d1d5"],
			played: "d1d8",
			moveEvals: [ev("d1d5", 900), ev("a1b2", 880), ev("d1d8", 0)],
		});

	test("002 US2.3 focus-rule.missed-wins-playout: a Solving move at or above the winning line starts a play-out against the device engine", async () => {
		const { engine, calls } = fakeEngine({ replies: ["h8g7"] });
		const { answers } = setup(wonDrill(), { focus: "missed_wins", engine });
		tap("d1d5");
		await flush();
		expect(answers).toHaveLength(0);
		expect(calls).toEqual(["bestMove 300"]);
		expect(board().getAttribute("data-fen")).toStartWith("8/6k1/");
		expect(screen.getByTestId("drill-playout")).toHaveAttribute(
			"data-moves",
			"",
		);
	});

	test("002 US2.3 focus-rule.missed-wins-playout: the engine's quiet reply is marked on the board and the prompt says it is the Player's turn", async () => {
		// Live Drill m:9c676ff5-...:27: Black plays Bxd5 (91% by the stored
		// scores) and the engine answers a2-a3, one square of a rook pawn.
		const { engine, calls } = fakeEngine({ replies: ["a2a3"] });
		const { answers } = setup(
			mistakeDrill({
				colour: "black",
				fen: "2krr3/ppp2ppp/3bbn2/q2P4/2P1p3/1P2Q2P/P2N1PP1/R1B1KB1R b KQ - 0 14",
				played: "e6f5",
				best: "e6d5",
				pv: ["e6d5", "a2a3"],
				moveEvals: [ev("e6d5", -644), ev("e6f5", -291), ev("c8b8", -335)],
				winBefore: 90.7,
			}),
			{ focus: "missed_wins", engine },
		);
		tap("e6d5");
		expect(screen.getByTestId("drill-prompt")).toHaveTextContent(
			"The engine is replying as White",
		);
		expect(board()).toHaveAttribute("data-last-move", "e6d5");
		await flush();
		expect(calls).toEqual(["bestMove 300"]);
		expect(answers).toHaveLength(0);
		expect(board().getAttribute("data-fen")).toStartWith(
			"2krr3/ppp2ppp/3b1n2/q2b4/2P1p3/PP2Q2P/3N1PP1/",
		);
		expect(board()).toHaveAttribute("data-last-move", "a2a3");
		expect(screen.getByTestId("drill-playout")).toHaveAttribute(
			"data-turn",
			"player",
		);
		expect(screen.getByTestId("drill-prompt")).toHaveTextContent(
			"Your move as Black: reach 90% within 15 moves",
		);
		// react-chessboard draws a square's style on the layer over its colour.
		const mark = (at: string) =>
			(square(at).lastElementChild as HTMLElement).style.background;
		expect(mark("a2")).not.toBe("");
		expect(mark("a3")).toBe(mark("a2"));
		expect(mark("b3")).toBe("");
	});

	test("002 US2.3 focus-rule.missed-wins-playout: when the device engine fails, the Solving move is still answered, so the Drill does not stay open", async () => {
		const broken: Engine = {
			bestMove: () => Promise.reject(new Error("the engine failed")),
			evaluate: () => Promise.reject(new Error("the engine failed")),
			analyse: () => Promise.reject(new Error("the engine failed")),
			dispose() {},
		};
		const error = jest.spyOn(console, "error").mockImplementation(() => {});
		const { answers, next } = setup(wonDrill(), {
			focus: "missed_wins",
			engine: broken,
		});
		tap("d1d5");
		await flush();
		error.mockRestore();
		expect(answers).toHaveLength(1);
		expect(answers[0]).toMatchObject({
			moves: ["d1d5"],
			solved: true,
			grade: "good",
			rule: "playout",
		});
		expect(answers[0]?.playout).toBeUndefined();
		expect(screen.getByTestId("drill-playout-failed")).toBeInTheDocument();
		expect(screen.getByTestId("drill-verdict")).toHaveAttribute(
			"data-solved",
			"true",
		);
		fireEvent.click(screen.getByTestId("drill-next"));
		expect(next).toHaveBeenCalledTimes(1);
	});

	test("002 US2.4 focus-rule.missed-wins-playout: reaching 90% within 15 moves Solves the Drill", async () => {
		const { engine, calls } = fakeEngine({
			replies: ["h8g7", "g7h6"],
			scores: [
				{ cp: 300, mate: null },
				{ cp: 900, mate: null },
			],
		});
		const { answers } = setup(wonDrill(), { focus: "missed_wins", engine });
		tap("d1d5");
		await flush();
		tap("a1b2");
		await flush();
		expect(answers).toHaveLength(0);
		tap("b2c3");
		await flush();
		expect(calls).toEqual([
			"bestMove 300",
			"evaluate 100000",
			"bestMove 300",
			"evaluate 100000",
			// The Review's continuation after the play-out (`review.continuation`).
			"analyse 100000",
		]);
		expect(answers).toHaveLength(1);
		expect(answers[0]).toMatchObject({
			moves: ["d1d5"],
			solved: true,
			grade: "good",
			rule: "playout",
			playout: { moves: ["a1b2", "b2c3"] },
		});
		expect(answers[0]?.playout?.peakWin).toBeGreaterThanOrEqual(90);
		expect(screen.getByTestId("drill-verdict")).toHaveAttribute(
			"data-solved",
			"true",
		);
	});

	test("002 US2.4 focus-rule.missed-wins-playout: not reaching 90% within 15 moves is Not solved", async () => {
		// After Qd3 the White king walks a1-h1 then h2-a2, never repeating a
		// position; the Black king steps between h8 and g8.
		const walk = ["a1", "b1", "c1", "d1", "e1", "f1", "g1", "h1"];
		const squares = [...walk, "h2", "g2", "f2", "e2", "d2", "c2", "b2", "a2"];
		const player = squares.slice(1).map((to, i) => `${squares[i]}${to}`);
		expect(player).toHaveLength(PLAYOUT_MAX_MOVES);
		const replies = player.map((_, i) => (i % 2 === 0 ? "h8g8" : "g8h8"));
		replies.push("h8g8");
		const { engine } = fakeEngine({
			replies,
			scores: player.map(() => ({ cp: 400, mate: null })),
		});
		const { answers } = setup(
			mistakeDrill({
				fen: WON,
				best: "d1d3",
				pv: ["d1d3"],
				played: "d1d8",
				moveEvals: [ev("d1d3", 900), ev("d1d8", 0)],
			}),
			{ focus: "missed_wins", engine },
		);
		tap("d1d3");
		await flush();
		for (const uci of player) {
			expect(answers).toHaveLength(0);
			tap(uci);
			await flush();
		}
		expect(answers).toHaveLength(1);
		expect(answers[0]).toMatchObject({
			solved: false,
			grade: "again",
			rule: "playout",
		});
		expect(answers[0]?.playout?.moves).toEqual(player);
	});

	test("002 US2.3 focus-rule.missed-wins-playout: leaving the play-out half way is Not solved", async () => {
		const { engine } = fakeEngine({ replies: ["h8g7"] });
		const { answers, view } = setup(wonDrill(), {
			focus: "missed_wins",
			engine,
		});
		tap("d1d5");
		await flush();
		view.unmount();
		expect(answers).toHaveLength(1);
		expect(answers[0]).toMatchObject({
			solved: false,
			grade: "again",
			playout: { moves: [] },
		});
	});

	test("002 US2.3 focus-rule.missed-wins-playout: an engine that fails mid play-out leaves the play-out Not solved", async () => {
		// One reply, then no score for the Player's play-out move: evaluate throws.
		const { engine } = fakeEngine({ replies: ["h8g7"] });
		const error = jest.spyOn(console, "error").mockImplementation(() => {});
		const { answers } = setup(wonDrill(), { focus: "missed_wins", engine });
		tap("d1d5");
		await flush();
		tap("a1b2");
		await flush();
		error.mockRestore();
		expect(answers).toHaveLength(1);
		expect(answers[0]).toMatchObject({
			moves: ["d1d5"],
			solved: false,
			grade: "again",
			rule: "playout",
			playout: { moves: ["a1b2"] },
		});
		expect(screen.getByTestId("drill-playout-failed")).toHaveTextContent(
			"stopped during the play-out",
		);
	});

	test("002 US2.3 focus-rule.missed-wins-playout: a Focus that changes during the play-out does not end it", async () => {
		const { engine } = fakeEngine({ replies: ["h8g7"] });
		const { answers, view } = setup(wonDrill(), {
			focus: "missed_wins",
			engine,
		});
		tap("d1d5");
		await flush();
		view.rerender(
			<EngineProvider engine={() => engine}>
				<DrillPlayer
					drill={wonDrill()}
					focus={null}
					winningLine={80}
					onAnswer={(a) => answers.push(a)}
					onNext={() => {}}
				/>
			</EngineProvider>,
		);
		await flush();
		expect(answers).toEqual([]);
		expect(screen.queryByTestId("drill-verdict")).toBeNull();
	});

	test("002 US2.3 focus-rule.missed-wins-playout: below the winning line there is no play-out", async () => {
		const { engine, calls } = fakeEngine({});
		const { answers } = setup(
			mistakeDrill({
				fen: WON,
				best: "d1d5",
				pv: ["d1d5"],
				moveEvals: [ev("d1d5", 200), ev("d1d8", 0)],
			}),
			{ focus: "missed_wins", engine },
		);
		tap("d1d5");
		await flush();
		expect(calls).toEqual([]);
		expect(answers[0]).toMatchObject({ solved: true, rule: "playout" });
		expect(answers[0]?.playout).toBeUndefined();
	});

	test("002 US2.3 focus-rule.missed-wins-playout: a Puzzle Drill's final position is judged by the device engine", async () => {
		const { engine, calls } = fakeEngine({ scores: [{ cp: 100, mate: null }] });
		const { answers } = setup(
			{
				kind: "puzzle",
				id: "p:q1",
				puzzle: {
					id: "q1",
					fen: "7k/8/8/8/8/8/8/K2Q4 b - - 0 1",
					moves: ["h8g8", "d1d5"],
					rating: 1200,
					themes: ["advantage"],
				},
			},
			{ focus: "missed_wins", engine },
		);
		advance(PUZZLE_INTRO_MS);
		tap("d1d5");
		await flush();
		expect(calls).toEqual(["evaluate 100000"]);
		expect(answers[0]).toMatchObject({ solved: true, rule: "playout" });
	});
});

describe("Focus play rules across Tries", () => {
	test("002 US2.7 focus-rule.rushed-each-try: after a wrong Try is taken back, the board again takes no move for 5 seconds", () => {
		const { answers } = setup(mistakeDrill(), { focus: "rushed" });
		advance(RUSHED_WAIT_MS);
		tap("h2h3");
		advance(TAKE_BACK_MS);
		expect(screen.getByTestId("drill-countdown")).toHaveTextContent("5");
		tap("d1d8");
		expect(board()).toHaveAttribute("data-fen", BACK_RANK);
		expect(answers).toHaveLength(1);
		advance(RUSHED_WAIT_MS);
		expect(screen.queryByTestId("drill-countdown")).toBeNull();
		tap("d1d8");
		expect(screen.getByTestId("drill-verdict")).toBeInTheDocument();
		expect(answers).toHaveLength(1);
	});

	test("002 US2.7 focus-rule.rushed-each-try: after a Reset mid puzzle, the board again takes no move for 5 seconds", () => {
		const { answers } = setup(mate3Drill, { focus: "rushed" });
		advance(PUZZLE_INTRO_MS + RUSHED_WAIT_MS);
		tap("f7h6");
		advance(PUZZLE_REPLY_MS);
		// Later puzzle moves have no wait.
		expect(screen.queryByTestId("drill-countdown")).toBeNull();
		fireEvent.click(screen.getByTestId("drill-reset"));
		expect(screen.getByTestId("drill-countdown")).toHaveTextContent("5");
		tap("f7h6");
		expect(board()).toHaveAttribute("data-fen", MATE3_AT[1]);
		advance(RUSHED_WAIT_MS);
		tap("f7h6");
		advance(PUZZLE_REPLY_MS);
		expect(board()).toHaveAttribute("data-fen", MATE3_AT[3]);
		expect(answers).toHaveLength(0);
	});

	test("002 US2.8 focus-rule.clock-across-tries: a wrong Try, a Hint and a Reset do not restart the clock, and at zero the Review opens after the best move", () => {
		const { answers } = setup(mistakeDrill(), { focus: "time_trouble" });
		advance(3000);
		tap("h2h3");
		advance(TAKE_BACK_MS);
		fireEvent.click(screen.getByTestId("drill-hint"));
		fireEvent.click(screen.getByTestId("drill-reset"));
		advance(1000 - TAKE_BACK_MS);
		expect(screen.getByTestId("drill-clock")).toHaveTextContent("0:06");
		expect(answers).toHaveLength(1);
		advance(CLOCK_MS - 4000);
		// The Answer was final at the wrong Try; clock zero ends the Drill.
		expect(answers).toHaveLength(1);
		expect(answers[0]).toMatchObject({ grade: "again", wrongTry: true });
		expect(screen.getByTestId("drill-verdict")).toHaveTextContent("Not solved");
		expect(board()).toHaveAttribute("data-last-move", "d1d8");
	});

	test("002 US2.8 focus-rule.clock-across-tries: a Hint and a Reset alone leave the clock running to zero, Not solved", () => {
		const { answers } = setup(mate3Drill, { focus: "time_trouble" });
		advance(PUZZLE_INTRO_MS);
		tap("f7h6");
		advance(PUZZLE_REPLY_MS);
		advance(2000);
		fireEvent.click(screen.getByTestId("drill-hint"));
		fireEvent.click(screen.getByTestId("drill-reset"));
		// Back on move 1, the clock of the furthest move runs on.
		expect(screen.getByTestId("drill-clock")).toHaveTextContent("0:08");
		tap("f7h6");
		advance(PUZZLE_REPLY_MS);
		expect(screen.getByTestId("drill-clock")).toHaveTextContent("0:08");
		advance(CLOCK_MS);
		expect(answers).toEqual([
			expect.objectContaining({
				solved: false,
				grade: "again",
				timedOut: true,
				hints: 1,
				rule: "clock",
			}),
		]);
	});

	/** White Ka1 Qd1 against Kh8: Qd5 keeps a won position. */
	const WON = "7k/8/8/8/8/8/8/K2Q4 w - - 0 1";
	const wonDrill = () =>
		mistakeDrill({
			fen: WON,
			best: "d1d5",
			pv: ["d1d5"],
			played: "d1d8",
			moveEvals: [ev("d1d5", 900), ev("a1b2", 880), ev("d1d8", 0)],
		});

	test("002 US2.3 focus-rule.missed-wins-playout: a right first Try after a Hint still plays out", async () => {
		const { engine, calls } = fakeEngine({ replies: ["h8g7"] });
		const { answers } = setup(wonDrill(), { focus: "missed_wins", engine });
		fireEvent.click(screen.getByTestId("drill-hint"));
		tap("d1d5");
		await flush();
		expect(calls).toEqual(["bestMove 300"]);
		expect(answers).toHaveLength(0);
		expect(board()).toHaveAttribute("data-hint-from", "");
		fireEvent.click(screen.getByTestId("drill-playout-stop"));
		expect(answers[0]).toMatchObject({
			solved: false,
			grade: "again",
			hints: 1,
			playout: { moves: [] },
		});
	});

	test("002 US2.3 focus-rule.missed-wins-playout: a right move found only after a wrong Try runs no play-out", async () => {
		const { engine, calls } = fakeEngine({ replies: ["h8g7"] });
		const { answers } = setup(wonDrill(), { focus: "missed_wins", engine });
		tap("d1d8");
		advance(TAKE_BACK_MS);
		tap("d1d5");
		await flush();
		expect(calls).toEqual([]);
		expect(answers).toHaveLength(1);
		expect(answers[0]).toMatchObject({ grade: "again", wrongTry: true });
		expect(answers[0]?.playout).toBeUndefined();
		expect(screen.getByTestId("drill-verdict")).toHaveTextContent("Not solved");
	});
});

describe("Combination", () => {
	const OPEN = THREE_MOVES.fen;
	const combo = (view: MistakeDrillView = THREE_MOVES): PlayableDrill => ({
		kind: "mistake",
		id: view.id,
		mistake: view,
	});
	const prompt = () => screen.getByTestId("drill-prompt");
	const count = () => screen.getByTestId("drill-move-count");

	/** Nf3, Nc6 replied: move 2 waits. */
	function toMove2() {
		tap("g1f3");
		advance(PUZZLE_REPLY_MS);
		expect(board()).toHaveAttribute("data-fen", after(OPEN, "g1f3", "b8c6"));
	}

	test("002 US6.1 combo.after-first-move: Solving the first move plays the line's reply and asks for the next move, Move 2 of 3", () => {
		const { answers } = setup(combo());
		expect(count()).toHaveTextContent("Move 1 of 3");
		tap("g1f3");
		expect(answers).toHaveLength(0);
		advance(PUZZLE_REPLY_MS);
		expect(board()).toHaveAttribute("data-fen", after(OPEN, "g1f3", "b8c6"));
		expect(board()).toHaveAttribute("data-last-move", "b8c6");
		expect(prompt()).toHaveTextContent("Find White's next move");
		expect(count()).toHaveTextContent("Move 2 of 3");
		expect(screen.getByTestId("drill-combo-good")).toHaveTextContent(
			"Nf3 works. Black replied Nc6.",
		);
		expect(answers).toHaveLength(0);
	});

	test("002 US6.4 combo.grade: every move right at its first Try with the best first move is Solved, graded Good, saved at the end", () => {
		const { answers } = setup(combo());
		toMove2();
		tap("f1b5");
		advance(PUZZLE_REPLY_MS);
		expect(count()).toHaveTextContent("Move 3 of 3");
		expect(answers).toHaveLength(0);
		tap("b5a4");
		expect(answers).toEqual([
			expect.objectContaining({
				moves: ["g1f3", "f1b5", "b5a4"],
				solved: true,
				grade: "good",
				combo: { asked: 3, slipAt: null, slip: null, offLine: false },
			}),
		]);
		expect(screen.getByTestId("drill-verdict")).toHaveTextContent("Solved");
		// The Review: the Drill's 5 half-moves, then the stored tail after a divider.
		const chips = screen
			.getAllByTestId("review-move")
			.map((c) => c.textContent);
		expect(chips).toEqual(["Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6", "O-O"]);
		expect(screen.getByTestId("review-divider")).toBeInTheDocument();
	});

	test("002 US6.5 combo.wrong-try combo.grade: a wrong first Try at a later move is taken back with the found moves kept; the Answer is Hard, not Solved, saved at the slip", () => {
		const { answers } = setup(combo());
		toMove2();
		tap("f1b5");
		advance(PUZZLE_REPLY_MS);
		const move3 = after(OPEN, "g1f3", "b8c6", "f1b5", "a7a6");
		expect(board()).toHaveAttribute("data-fen", move3);
		tap("b5c4");
		expect(screen.getByTestId("drill-try-message")).toHaveTextContent(
			WRONG_TRY_MESSAGE,
		);
		expect(answers).toEqual([
			expect.objectContaining({
				solved: false,
				grade: "hard",
				combo: { asked: 3, slipAt: 3, slip: "wrong", offLine: false },
			}),
		]);
		advance(TAKE_BACK_MS);
		expect(board()).toHaveAttribute("data-fen", move3);
		expect(count()).toHaveTextContent("Move 3 of 3");
		tap("b5a4");
		expect(answers).toHaveLength(1);
		expect(screen.getByTestId("drill-verdict")).toHaveTextContent("Not solved");
		expect(screen.getByTestId("drill-grade")).toHaveAttribute(
			"data-grade",
			"hard",
		);
		expect(screen.getByTestId("drill-verdict-reason")).toHaveTextContent(
			COMBO_HARD_REASON,
		);
	});

	test("002 US6.6 combo.show-answer: Show answer at a later move plays only that move, the opponent replies, the Player goes on; graded Hard", () => {
		const { answers } = setup(combo());
		toMove2();
		fireEvent.click(screen.getByTestId("drill-show-answer"));
		// Only Bb5: the Drill goes on.
		expect(board()).toHaveAttribute("data-last-move", "f1b5");
		expect(screen.queryByTestId("drill-verdict")).toBeNull();
		expect(answers).toEqual([
			expect.objectContaining({
				solved: false,
				grade: "hard",
				combo: { asked: 3, slipAt: 2, slip: "shown", offLine: false },
			}),
		]);
		advance(PUZZLE_REPLY_MS);
		expect(board()).toHaveAttribute("data-last-move", "a7a6");
		expect(count()).toHaveTextContent("Move 3 of 3");
		tap("b5a4");
		expect(answers).toHaveLength(1);
		expect(screen.getByTestId("drill-verdict")).toHaveTextContent("Not solved");
	});

	test("002 US6.7 combo.hint combo.reset: Hint at a later move marks the piece, then its target square, and grades Hard; Reset goes back to the Drill's start", () => {
		const { answers } = setup(combo());
		toMove2();
		fireEvent.click(screen.getByTestId("drill-hint"));
		expect(board()).toHaveAttribute("data-hint-from", "f1");
		expect(board()).toHaveAttribute("data-hint-to", "");
		fireEvent.click(screen.getByTestId("drill-hint"));
		expect(board()).toHaveAttribute("data-hint-to", "b5");
		// A Hint keeps the Drill Solved, so the grade is not final yet.
		expect(answers).toHaveLength(0);
		fireEvent.click(screen.getByTestId("drill-reset"));
		expect(board()).toHaveAttribute("data-fen", OPEN);
		expect(board()).toHaveAttribute("data-hint-from", "");
		expect(prompt()).toHaveTextContent("Find the best move for White");
		expect(count()).toHaveTextContent("Move 1 of 3");
		// From the first move again; each move keeps its first outcome.
		toMove2();
		tap("f1b5");
		advance(PUZZLE_REPLY_MS);
		tap("b5a4");
		expect(answers).toEqual([
			expect.objectContaining({
				solved: true,
				grade: "hard",
				combo: { asked: 3, slipAt: 2, slip: "hint", offLine: false },
			}),
		]);
		expect(screen.getByTestId("drill-verdict")).toHaveTextContent("Solved");
		expect(screen.getByTestId("drill-grade")).toHaveAttribute(
			"data-grade",
			"hard",
		);
	});

	test("002 US6.7 combo.grade: a Hint at move 2, then a wrong first Try at move 3, is Hard and not Solved, saved at the wrong Try", () => {
		const { answers } = setup(combo());
		toMove2();
		fireEvent.click(screen.getByTestId("drill-hint"));
		tap("f1b5");
		advance(PUZZLE_REPLY_MS);
		expect(answers).toHaveLength(0);
		tap("b5c4");
		expect(answers).toEqual([
			expect.objectContaining({
				solved: false,
				grade: "hard",
				combo: { asked: 3, slipAt: 2, slip: "wrong", offLine: false },
			}),
		]);
		advance(TAKE_BACK_MS);
		tap("b5a4");
		expect(answers).toHaveLength(1);
		expect(screen.getByTestId("drill-verdict")).toHaveTextContent("Not solved");
	});

	test("002 US6.7 combo.grade: a Hint, then Show answer at the same move, is Hard and not Solved", () => {
		const { answers } = setup(combo());
		toMove2();
		fireEvent.click(screen.getByTestId("drill-hint"));
		fireEvent.click(screen.getByTestId("drill-show-answer"));
		expect(answers).toEqual([
			expect.objectContaining({
				solved: false,
				grade: "hard",
				combo: { asked: 3, slipAt: 2, slip: "shown", offLine: false },
			}),
		]);
		advance(PUZZLE_REPLY_MS);
		tap("b5a4");
		expect(answers).toHaveLength(1);
		expect(screen.getByTestId("drill-verdict")).toHaveTextContent("Not solved");
	});

	test("002 US6.8 combo.checks-pending: with no Combination checks yet, Solving the first move ends the Drill", () => {
		const { answers } = setup(combo(NO_CHECKS));
		expect(screen.queryByTestId("drill-move-count")).toBeNull();
		tap("g1f3");
		expect(answers).toEqual([
			expect.objectContaining({ solved: true, grade: "good" }),
		]);
		expect(answers[0]?.combo).toBeUndefined();
		expect(screen.getByTestId("drill-verdict")).toHaveTextContent("Solved");
		advance(PUZZLE_REPLY_MS);
		expect(board()).toHaveAttribute("data-fen", after(OPEN, "g1f3"));
	});

	test("002 US6.9 combo.after-first-move: a line that ends in mate after the 2nd move ends the Combination there", () => {
		const { answers } = setup(combo(MATE_AT_TWO));
		expect(count()).toHaveTextContent("Move 1 of 2");
		tap("e3e8");
		advance(PUZZLE_REPLY_MS);
		tap("e2e8");
		expect(answers).toEqual([
			expect.objectContaining({
				solved: true,
				grade: "good",
				combo: { asked: 2, slipAt: null, slip: null, offLine: false },
			}),
		]);
		expect(screen.getByTestId("drill-verdict")).toHaveTextContent("Solved");
	});

	test("002 US6.10 combo.after-first-move: a first move found after a wrong Try ends the Drill with no Combination", () => {
		const { answers } = setup(combo());
		tap("a2a3");
		advance(TAKE_BACK_MS);
		tap("g1f3");
		advance(PUZZLE_REPLY_MS);
		expect(answers).toHaveLength(1);
		expect(answers[0]?.combo).toBeUndefined();
		expect(screen.getByTestId("drill-verdict")).toHaveTextContent("Not solved");
		expect(board()).toHaveAttribute("data-fen", after(OPEN, "g1f3"));
	});

	test("002 US6.3 combo.off-line: after a right move off the line, the device engine replies, searches and judges the next move", async () => {
		const { engine, calls } = fakeEngine({
			analyses: [
				{ move: "g8f6", pv: ["g8f6"], score: { cp: 30, mate: null } },
				{ move: "d2d3", pv: ["d2d3", "f8c5"], score: { cp: 40, mate: null } },
				{ move: "f8c5", pv: ["f8c5", "e1g1"], score: { cp: 40, mate: null } },
			],
		});
		const { answers } = setup(combo(), { engine });
		toMove2();
		// Bc4 is right by the stored scores but not the line's Bb5.
		tap("f1c4");
		expect(screen.getByTestId("drill-thinking")).toHaveTextContent(
			"Thinking...",
		);
		await flush();
		expect(board()).toHaveAttribute("data-last-move", "g8f6");
		expect(count()).toHaveTextContent("Move 3 of 3");
		expect(screen.queryByTestId("drill-thinking")).toBeNull();
		tap("d2d3");
		await flush();
		expect(answers).toEqual([
			expect.objectContaining({
				solved: true,
				grade: "good",
				combo: { asked: 3, slipAt: null, slip: null, offLine: true },
			}),
		]);
		await flush();
		expect(calls).toEqual([
			"analyse 100000",
			"analyse 100000",
			"analyse 100000",
		]);
		const chips = screen
			.getAllByTestId("review-move")
			.map((c) => c.textContent);
		expect(chips).toEqual(["Nf3", "Nc6", "Bc4", "Nf6", "d3", "Bc5", "O-O"]);
	});

	test("002 US6.3 combo.off-line: when the device engine fails off the line, the Combination ends at the Player's last right move", async () => {
		const error = jest.spyOn(console, "error").mockImplementation(() => {});
		const { answers } = setup(combo());
		toMove2();
		tap("f1c4");
		await flush();
		error.mockRestore();
		expect(answers).toEqual([
			expect.objectContaining({
				solved: true,
				grade: "good",
				combo: expect.objectContaining({ offLine: true }),
			}),
		]);
		expect(screen.getByTestId("drill-combo-ended")).toBeInTheDocument();
		expect(board()).toHaveAttribute("data-last-move", "f1c4");
	});
});
