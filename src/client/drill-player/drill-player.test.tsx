import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Chess } from "chess.js";

import type {
	AnswerPayload,
	MoveScore,
	PuzzleInfo,
} from "#/domain/training-types";
import {
	CLOCK_MS,
	PLAYOUT_MAX_MOVES,
	RUSHED_WAIT_MS,
} from "#/domain/training-types";
import type { Candidate, Score } from "#/domain/types";
import type { MistakeDrillView } from "#/lib/views";
import { EngineProvider } from "../engine/context";
import type { Engine } from "../engine/engine";
import {
	DrillPlayer,
	LINE_STEP_MS,
	type PlayableDrill,
	PUZZLE_INTRO_MS,
	PUZZLE_REPLY_MS,
} from "./index";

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

/** Black to move: Black plays a7a6, White mates with Rd8+ Rxd8 Rxe8#. */
const PUZZLE: PuzzleInfo = {
	id: "abc12",
	fen: "2r3k1/p4ppp/8/8/8/8/5PPP/3RR1K1 b - - 0 1",
	moves: ["a7a6", "d1d8", "c8d8", "e1e8"],
	rating: 1500,
	themes: ["backRankMate", "mateIn2"],
};

/** An engine that replies and judges from scripts, and checks every move is legal. */
function fakeEngine(script: { replies?: string[]; scores?: Score[] }) {
	const replies = [...(script.replies ?? [])];
	const scores = [...(script.scores ?? [])];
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

	test("002 US1.4 solve.within-5-points: a move more than 5 points worse is Not solved", () => {
		const { answers } = setup(mistakeDrill());
		tap("h2h3");
		expect(answers[0]).toMatchObject({ solved: false, grade: "again" });
		expect(screen.getByTestId("drill-verdict")).toHaveTextContent("Not solved");
	});

	test("002 US1.5 solve.shows-line drill.game-context solve.no-explanations: the best line plays on the board, the Game move and its link show", () => {
		const line = ["g2g3", "g8h8", "d1d8"];
		setup(mistakeDrill({ pv: line }));
		tap("h2h3");
		expect(screen.getByTestId("drill-best-line")).toHaveAttribute(
			"data-line",
			line.join(" "),
		);
		expect(screen.getByTestId("drill-best-line")).toHaveTextContent("Rd8#");
		// The board goes back to the Drill position, then plays every move of the line.
		expect(board()).toHaveAttribute("data-fen", BACK_RANK);
		advance(LINE_STEP_MS);
		expect(board().getAttribute("data-fen")).toStartWith("6k1/5ppp/8/8/8/6P1/");
		advance(LINE_STEP_MS);
		expect(board().getAttribute("data-fen")).toStartWith("7k/");
		advance(LINE_STEP_MS);
		expect(board().getAttribute("data-fen")).toStartWith("3R3k/");
		expect(screen.getByTestId("drill-game-move")).toHaveAttribute(
			"data-uci",
			"g1f1",
		);
		expect(screen.getByTestId("drill-game-move")).toHaveTextContent("Kf1");
		expect(screen.getByTestId("drill-game-link")).toHaveAttribute(
			"href",
			"https://www.chess.com/game/live/123",
		);
		const text = screen.getByTestId("drill-player").textContent ?? "";
		expect(text).not.toMatch(/because|explanation|threat/i);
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
		expect(screen.getByTestId("drill-best-line")).toHaveAttribute(
			"data-line",
			"d1d8 c8d8 e1e8",
		);
		expect(screen.queryByTestId("drill-game-move")).toBeNull();
	});

	test("002 US3.2 solve.puzzle-moves: a move off the solution is Not solved", () => {
		const { answers } = setup(puzzleDrill);
		advance(PUZZLE_INTRO_MS);
		tap("g1f1");
		expect(answers[0]).toMatchObject({ solved: false, grade: "again" });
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
