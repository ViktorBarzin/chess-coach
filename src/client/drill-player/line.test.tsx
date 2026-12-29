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
	const asked: string[] = [];
	const engine: Engine = {
		async bestMove() {
			return null;
		},
		async evaluate(fen) {
			asked.push(fen);
			const score = left.shift();
			if (!score) throw new Error("no score left");
			return score;
		},
		dispose() {},
	};
	return { engine, asked };
}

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

test("003 US2.3 opening-drill.solve: the Repertoire move is Solved, grade good, and the line goes on", () => {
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
	tap("g1f3");
	expect(answers).toHaveLength(2);
	expect(screen.getByTestId("line-done")).toHaveTextContent("2 of 2 moves");
	fireEvent.click(screen.getByTestId("drill-next"));
	expect(done).toHaveBeenCalledTimes(1);
});

test("003 US2.4 opening-drill.wrong-move: another move is Not solved, shows the Repertoire move and the 5-point check, and waits for the Repertoire move", async () => {
	// Nf3 then Nc3, each after its move with Black to move: 52 and 49 win.
	const { engine } = fakeEngine([
		{ cp: 30, mate: null },
		{ cp: 10, mate: null },
	]);
	const { answers } = setup(WHITE_LINE, engine);
	tap("e2e4");
	advance(OPPONENT_MOVE_MS);
	advance(2000);
	tap("b1c3");
	expect(answers).toHaveLength(1);
	expect(screen.getByTestId("line-verdict")).toHaveAttribute(
		"data-solved",
		"false",
	);
	expect(screen.getByTestId("line-expected")).toHaveAttribute(
		"data-uci",
		"g1f3",
	);
	expect(screen.getByTestId("line-expected")).toHaveTextContent("Nf3");
	await flush();
	expect(screen.getByTestId("line-gap")).toHaveAttribute("data-within", "true");
	// The board waits: still the position before the move.
	expect(board().getAttribute("data-fen")?.startsWith(AFTER_E5)).toBe(true);
	tap("d2d4");
	expect(answers).toHaveLength(1);
	tap("g1f3");
	expect(answers[1]).toEqual({
		drillId: openingDrillId("white", AFTER_E5, "g1f3"),
		// Every move tried at the step, the ignored d4 too.
		moves: ["b1c3", "d2d4", "g1f3"],
		ms: 2000,
		solved: false,
		grade: "again",
		rule: "none",
	});
	expect(screen.getByTestId("line-done")).toHaveTextContent("1 of 2 moves");
});

test("003 US2.4 opening-drill.wrong-move: a move more than 5 points worse says so", async () => {
	// After Nf3: +30; after Ba6: -300 for White.
	const { engine } = fakeEngine([
		{ cp: 30, mate: null },
		{ cp: -300, mate: null },
	]);
	setup(WHITE_LINE, engine);
	tap("e2e4");
	advance(OPPONENT_MOVE_MS);
	tap("f1a6");
	await flush();
	expect(screen.getByTestId("line-gap")).toHaveAttribute(
		"data-within",
		"false",
	);
});

test("003 US2.5 opening-drill.answers-every-move: leaving after a wrong move still records that step's Answer", () => {
	const { engine } = fakeEngine([]);
	const { answers, view } = setup(WHITE_LINE, engine);
	tap("d2d4");
	view.unmount();
	expect(answers).toEqual([
		expect.objectContaining({
			drillId: openingDrillId("white", START, "e2e4"),
			moves: ["d2d4"],
			solved: false,
			grade: "again",
		}),
	]);
});
