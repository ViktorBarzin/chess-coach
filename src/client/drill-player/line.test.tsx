import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { act, fireEvent, render, screen } from "@testing-library/react";

import { openingDrillId } from "#/domain/drill-id";
import type { Line } from "#/domain/repertoire-types";
import { OPPONENT_MOVE_MS } from "#/domain/repertoire-types";
import type { AnswerPayload } from "#/domain/training-types";
import type { Score } from "#/domain/types";
import { EngineProvider } from "../engine/context";
import type { Engine } from "../engine/engine";
import { LinePlayer, START_FEN } from "./line";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -";
const AFTER_E4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -";
const AFTER_E5 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -";

/** 1.e4 e5 2.Nf3 as White: two Player steps, one opponent step. */
const WHITE_LINE: Line = {
	colour: "white",
	steps: [
		{
			positionKey: START,
			uci: "e2e4",
			by: "player",
			drillId: openingDrillId("white", START, "e2e4"),
		},
		{ positionKey: AFTER_E4, uci: "e7e5", by: "opponent" },
		{
			positionKey: AFTER_E5,
			uci: "g1f3",
			by: "player",
			drillId: openingDrillId("white", AFTER_E5, "g1f3"),
		},
	],
};

const AFTER_NF3 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq -";

/** 1.e4 e5 2.Nf3 Nc6 as Black: two Player steps after opponent moves. */
const BLACK_LINE_LONG: Line = {
	colour: "black",
	steps: [
		{ positionKey: START, uci: "e2e4", by: "opponent" },
		{
			positionKey: AFTER_E4,
			uci: "e7e5",
			by: "player",
			drillId: openingDrillId("black", AFTER_E4, "e7e5"),
		},
		{ positionKey: AFTER_E5, uci: "g1f3", by: "opponent" },
		{
			positionKey: AFTER_NF3,
			uci: "b8c6",
			by: "player",
			drillId: openingDrillId("black", AFTER_NF3, "b8c6"),
		},
	],
};

/** 1.e4 e5 as Black: the opponent moves first. */
const BLACK_LINE: Line = {
	colour: "black",
	steps: [
		{ positionKey: START, uci: "e2e4", by: "opponent" },
		{
			positionKey: AFTER_E4,
			uci: "e7e5",
			by: "player",
			drillId: openingDrillId("black", AFTER_E4, "e7e5"),
		},
	],
};

/** Scores in the order the engine is asked, from White's side. */
function fakeEngine(scores: Score[]) {
	const left = [...scores];
	const asked: { fen: string; nodes: number }[] = [];
	const engine: Engine = {
		async bestMove() {
			return null;
		},
		async evaluate(fen, nodes) {
			asked.push({ fen, nodes });
			const score = left.shift();
			if (!score) throw new Error("no score left");
			return score;
		},
		async analyse() {
			throw new Error("analyse is not scripted");
		},
		dispose() {},
	};
	return { engine, asked };
}

/** The Repertoire move keeps +30; the Try's score decides the gap. */
const within = () =>
	fakeEngine([
		{ cp: 30, mate: null },
		{ cp: 10, mate: null },
	]);
const outside = () =>
	fakeEngine([
		{ cp: 30, mate: null },
		{ cp: -300, mate: null },
	]);

function setup(line: Line, engine: Engine = fakeEngine([]).engine) {
	const answers: AnswerPayload[] = [];
	const done = jest.fn();
	const view = render(
		<EngineProvider engine={() => engine}>
			<LinePlayer line={line} onAnswer={(a) => answers.push(a)} onDone={done} />
		</EngineProvider>,
	);
	return { answers, done, view };
}

function board() {
	return screen.getByTestId("drill-board");
}

function tap(uci: string) {
	for (const sq of [uci.slice(0, 2), uci.slice(2, 4)]) {
		const el = document.querySelector(`[data-square="${sq}"]`);
		if (!el) throw new Error(`no square ${sq}`);
		act(() => {
			fireEvent.click(el);
		});
	}
}

function click(testId: string) {
	act(() => {
		fireEvent.click(screen.getByTestId(testId));
	});
}

function fenNow(): string {
	return board().getAttribute("data-fen") ?? "";
}

function advance(ms: number) {
	act(() => {
		jest.advanceTimersByTime(ms);
	});
}

async function flush() {
	await act(async () => {
		for (let i = 0; i < 10; i++) await Promise.resolve();
	});
}

beforeEach(() => {
	jest.useFakeTimers();
});
afterEach(() => {
	jest.useRealTimers();
});

test("003 US2.1 opening-drill.line-play: a line starts from move 1, the Player's side at the bottom", () => {
	setup(WHITE_LINE);
	expect(board()).toHaveAttribute("data-fen", START_FEN);
	expect(board()).toHaveAttribute("data-orientation", "white");
});

test("003 US2.2 outcome.opponent-reply-fast: the opponent's move from the line is on the board within half a second", () => {
	setup(BLACK_LINE);
	expect(OPPONENT_MOVE_MS).toBeLessThan(500);
	advance(OPPONENT_MOVE_MS);
	expect(board().getAttribute("data-fen")?.startsWith(AFTER_E4)).toBe(true);
});

test("003 US2.3 opening-drill.solve: a first Try that is the Repertoire move is Solved, grade good, and the line goes on", () => {
	const { answers, done } = setup(WHITE_LINE);
	advance(1500);
	tap("e2e4");
	expect(answers).toEqual([
		{
			drillId: openingDrillId("white", START, "e2e4"),
			moves: ["e2e4"],
			ms: 1500,
			solved: true,
			grade: "good",
			rule: "none",
		},
	]);
	expect(screen.getByTestId("line-verdict")).toHaveAttribute(
		"data-solved",
		"true",
	);
	advance(OPPONENT_MOVE_MS);
	expect(board().getAttribute("data-fen")?.startsWith(AFTER_E5)).toBe(true);
	// The verdict of the step just finished stays while the next one waits.
	expect(screen.getByTestId("line-verdict")).toHaveAttribute("data-step", "0");
	tap("g1f3");
	expect(answers).toHaveLength(2);
	expect(answers[1]).toMatchObject({ solved: true, grade: "good" });
	expect(screen.getByTestId("line-done")).toHaveTextContent("2 of 2 moves");
	fireEvent.click(screen.getByTestId("drill-next"));
	expect(done).toHaveBeenCalledTimes(1);
});

test("003 US2.5 opening-drill.answers-every-move: each Player move has its own Answer, saved when final, and leaving mid-line adds none", async () => {
	const { engine } = outside();
	const { answers, view } = setup(WHITE_LINE, engine);
	tap("e2e4");
	expect(answers.map((a) => a.drillId)).toEqual([
		openingDrillId("white", START, "e2e4"),
	]);
	advance(OPPONENT_MOVE_MS);
	tap("d2d4");
	await flush();
	// The wrong first Try's Answer is already saved; leaving writes nothing more.
	expect(answers.map((a) => a.drillId)).toEqual([
		openingDrillId("white", START, "e2e4"),
		openingDrillId("white", AFTER_E5, "g1f3"),
	]);
	view.unmount();
	expect(answers).toHaveLength(2);
});

test("003 US2.7 opening-drill.wrong-try: another move is taken back, the board stays, the message shows, the Repertoire move is not revealed, and the Answer is Again at once", async () => {
	const { engine, asked } = outside();
	const { answers } = setup(WHITE_LINE, engine);
	tap("e2e4");
	advance(OPPONENT_MOVE_MS);
	const before = fenNow();
	advance(2000);
	tap("b1c3");
	expect(fenNow()).toBe(before);
	expect(screen.getByTestId("drill-try-message")).toHaveTextContent(
		"Not your repertoire move. Try again.",
	);
	expect(screen.queryByTestId("line-expected")).toBeNull();
	expect(screen.queryByTestId("line-gap")).toBeNull();
	expect(document.body.textContent).not.toContain("Nf3");
	expect(board()).toHaveAttribute("data-hint-from", "");
	expect(board()).toHaveAttribute("data-hint-to", "");
	expect(answers[1]).toEqual({
		drillId: openingDrillId("white", AFTER_E5, "g1f3"),
		moves: ["b1c3"],
		ms: 2000,
		solved: false,
		grade: "again",
		rule: "none",
		wrongTry: true,
	});
	await flush();
	// More than 5 points worse: no good-move note.
	expect(asked.map((a) => a.nodes)).toEqual([100_000, 100_000]);
	expect(screen.queryByTestId("line-good-move")).toBeNull();
	// A second wrong Try and then the Repertoire move add no Answer.
	tap("d2d4");
	expect(fenNow()).toBe(before);
	tap("g1f3");
	expect(answers).toHaveLength(2);
	expect(screen.getByTestId("line-verdict")).toHaveAttribute(
		"data-solved",
		"false",
	);
	expect(screen.getByTestId("line-verdict")).toHaveAttribute("data-step", "2");
	expect(screen.getByTestId("line-verdict-reason")).toHaveTextContent(
		"Your first Try was not the best move, so this counts as Not solved.",
	);
	expect(screen.getByTestId("line-done")).toHaveTextContent("1 of 2 moves");
});

test("003 US2.7 opening-drill.wrong-try: a wrong Try within 5 points of the Repertoire move also says it was a good move", async () => {
	const { engine } = within();
	setup(WHITE_LINE, engine);
	tap("e2e4");
	advance(OPPONENT_MOVE_MS);
	tap("b1c3");
	await flush();
	expect(screen.getByTestId("drill-try-message")).toHaveTextContent(
		"Not your repertoire move. Try again.",
	);
	expect(screen.getByTestId("line-good-move")).toHaveTextContent(
		"A good move, but not your repertoire move.",
	);
	// The note goes with the next Try.
	tap("g1f3");
	expect(screen.queryByTestId("line-good-move")).toBeNull();
	expect(screen.queryByTestId("drill-try-message")).toBeNull();
});

test("003 US2.8 opening-drill.hint: the first Hint marks the piece, the second its target square, and the move then grades Hard", () => {
	const { answers } = setup(WHITE_LINE);
	tap("e2e4");
	advance(OPPONENT_MOVE_MS);
	click("drill-hint");
	expect(board()).toHaveAttribute("data-hint-from", "g1");
	expect(board()).toHaveAttribute("data-hint-to", "");
	expect(answers).toHaveLength(1);
	click("drill-hint");
	expect(board()).toHaveAttribute("data-hint-from", "g1");
	expect(board()).toHaveAttribute("data-hint-to", "f3");
	expect(screen.getByTestId("drill-hint")).toBeDisabled();
	tap("g1f3");
	expect(answers[1]).toEqual({
		drillId: openingDrillId("white", AFTER_E5, "g1f3"),
		moves: ["g1f3"],
		ms: 0,
		solved: true,
		grade: "hard",
		rule: "none",
		hints: 2,
	});
	expect(screen.getByTestId("line-verdict")).toHaveAttribute(
		"data-solved",
		"true",
	);
});

test("003 US2.8 opening-drill.grades: a Hint after a wrong Try shows and leaves the grade Again", async () => {
	const { engine } = outside();
	const { answers } = setup(WHITE_LINE, engine);
	tap("d2d4");
	await flush();
	click("drill-hint");
	expect(board()).toHaveAttribute("data-hint-from", "e2");
	tap("e2e4");
	expect(answers).toEqual([
		expect.objectContaining({
			moves: ["d2d4"],
			grade: "again",
			wrongTry: true,
		}),
	]);
});

test("003 US2.9 opening-drill.reset: Reset part way goes back to the line's first move, the line plays again, and answered moves get no second Answer", async () => {
	const { engine } = outside();
	const { answers } = setup(BLACK_LINE_LONG, engine);
	advance(OPPONENT_MOVE_MS);
	tap("e7e5");
	advance(OPPONENT_MOVE_MS);
	// Black's second move waits: a Hint, then Reset.
	click("drill-hint");
	expect(board()).toHaveAttribute("data-hint-from", "b8");
	expect(answers).toHaveLength(1);
	click("drill-reset");
	expect(fenNow()).toBe(START_FEN);
	expect(board()).toHaveAttribute("data-step", "0");
	// Reset clears the marks.
	expect(board()).toHaveAttribute("data-hint-from", "");
	// The app plays the opponent's moves again.
	advance(OPPONENT_MOVE_MS);
	expect(fenNow().startsWith(AFTER_E4)).toBe(true);
	// An answered move is judged the same way but writes nothing.
	tap("d7d5");
	await flush();
	expect(screen.getByTestId("drill-try-message")).toBeInTheDocument();
	expect(fenNow().startsWith(AFTER_E4)).toBe(true);
	tap("e7e5");
	advance(OPPONENT_MOVE_MS);
	expect(answers).toHaveLength(1);
	// The Hint used before Reset still counts.
	tap("b8c6");
	expect(answers).toHaveLength(2);
	expect(answers[1]).toMatchObject({
		drillId: openingDrillId("black", AFTER_NF3, "b8c6"),
		moves: ["b8c6"],
		solved: true,
		grade: "hard",
		hints: 1,
	});
	expect(screen.getByTestId("line-done")).toHaveTextContent("2 of 2 moves");
});

test("003 US2.10 opening-drill.show-answer: Show answer plays the Repertoire move, saves Again, and the line goes on", () => {
	const { answers } = setup(WHITE_LINE);
	tap("e2e4");
	advance(OPPONENT_MOVE_MS);
	click("drill-show-answer");
	expect(fenNow().startsWith(AFTER_NF3)).toBe(true);
	expect(answers[1]).toEqual({
		drillId: openingDrillId("white", AFTER_E5, "g1f3"),
		moves: [],
		ms: 0,
		solved: false,
		grade: "again",
		rule: "none",
		shown: true,
	});
	expect(screen.getByTestId("line-verdict")).toHaveAttribute(
		"data-solved",
		"false",
	);
	expect(screen.getByTestId("line-done")).toHaveTextContent("1 of 2 moves");
});

test("003 US2.10 opening-drill.show-answer: Show answer after Reset on an answered move writes nothing", () => {
	const { answers } = setup(WHITE_LINE);
	click("drill-show-answer");
	expect(answers).toHaveLength(1);
	advance(OPPONENT_MOVE_MS);
	click("drill-reset");
	expect(fenNow()).toBe(START_FEN);
	click("drill-show-answer");
	expect(fenNow().startsWith(AFTER_E4)).toBe(true);
	expect(answers).toHaveLength(1);
});

test("003 US2.11 opening-drill.review: when the line ends the board stays at its last position and the Review steps through the line's moves by hand, with no continuation", () => {
	const { done } = setup(WHITE_LINE);
	tap("e2e4");
	advance(OPPONENT_MOVE_MS);
	tap("g1f3");
	const last = fenNow();
	expect(last.startsWith(AFTER_NF3)).toBe(true);
	// Nothing moves by itself.
	advance(10_000);
	expect(fenNow()).toBe(last);
	const chips = screen.getAllByTestId("review-move").map((c) => c.textContent);
	expect(chips).toEqual(["e4", "e5", "Nf3"]);
	expect(screen.queryByTestId("review-divider")).toBeNull();
	// Back one half-move, the opponent's included.
	click("review-back");
	expect(fenNow().startsWith(AFTER_E5)).toBe(true);
	click("review-back");
	expect(fenNow().startsWith(AFTER_E4)).toBe(true);
	// Replay: the start; Forward one half-move per tap, and no further than the line.
	click("review-replay");
	expect(fenNow()).toBe(START_FEN);
	click("review-forward");
	expect(fenNow().startsWith(AFTER_E4)).toBe(true);
	click("review-forward");
	click("review-forward");
	expect(fenNow()).toBe(last);
	expect(screen.getByTestId("review-forward")).toBeDisabled();
	click("drill-next");
	expect(done).toHaveBeenCalledTimes(1);
});
