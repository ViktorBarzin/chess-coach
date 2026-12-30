import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { linePositions } from "./moves";
import { ReviewControls, type ReviewLine, useReview } from "./review";

/** 1.e4 e5, White to move: the Drill was Nf3 Nc6 Bb5 a6 Ba4. */
const START = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";
const MOVES = ["g1f3", "b8c6", "f1b5", "a7a6", "b5a4"] as const;
const CONTINUATION = ["g8f6", "e1g1"] as const;
const POSITIONS = linePositions(START, [...MOVES, ...CONTINUATION]);
/** The position after `i` half-moves of the Drill and its continuation. */
function position(i: number): string {
	const fen = POSITIONS[i];
	if (fen === undefined) throw new Error(`no position ${i}`);
	return fen;
}

/** A puzzle: Black to move, a7a6 Rd8+ Rxd8 Rxd8#. */
const PUZZLE_START = "2r3k1/p4ppp/8/8/8/8/5PPP/3RR1K1 b - - 0 1";
const PUZZLE_MOVES = ["a7a6", "d1d8", "c8d8", "e1e8"] as const;
const PUZZLE_END = linePositions(PUZZLE_START, PUZZLE_MOVES)[4] ?? "";

let nexts = 0;
let renders: { fen: string; animate: boolean }[] = [];

function Harness(props: { line: ReviewLine }) {
	const review = useReview(props.line);
	renders.push({ fen: review.fen, animate: review.animate });
	return (
		<div>
			<output data-testid="fen">{review.fen}</output>
			<output data-testid="last">{review.lastMove ?? ""}</output>
			<output data-testid="animate">{String(review.animate)}</output>
			<ReviewControls
				line={props.line}
				review={review}
				onNext={() => {
					nexts++;
				}}
			/>
		</div>
	);
}

const mistakeLine: ReviewLine = {
	start: START,
	moves: MOVES,
	drillLength: MOVES.length,
	continuation: CONTINUATION,
};

const fen = () => screen.getByTestId("fen").textContent;
const current = () =>
	screen
		.getAllByTestId("review-move")
		.find((el) => el.getAttribute("aria-current") === "step");
const tap = (id: string) => fireEvent.click(screen.getByTestId(id));

beforeEach(() => {
	jest.useFakeTimers();
	nexts = 0;
	renders = [];
});
afterEach(() => {
	jest.useRealTimers();
});

describe("Review", () => {
	test("002 US7.1 review.at-end: opens at the final position with the last move marked, and nothing moves after 10 s", () => {
		render(<Harness line={mistakeLine} />);
		expect(fen()).toBe(position(5));
		expect(screen.getByTestId("last").textContent).toBe("b5a4");
		expect(current()?.textContent).toBe("Ba4");
		expect(current()?.getAttribute("data-index")).toBe("5");
		act(() => {
			jest.advanceTimersByTime(10_000);
		});
		expect(fen()).toBe(position(5));
		expect(new Set(renders.map((r) => r.fen))).toEqual(new Set([position(5)]));
		expect(screen.getByTestId("animate").textContent).toBe("false");
	});

	test("002 US7.1 review.at-end: the continuation arriving does not move the board", () => {
		const pending: ReviewLine = { ...mistakeLine, continuation: "pending" };
		const { rerender } = render(<Harness line={pending} />);
		expect(screen.getByTestId("review-pending")).toBeInTheDocument();
		expect(screen.getByTestId("review-forward")).toBeDisabled();
		rerender(<Harness line={mistakeLine} />);
		act(() => {
			jest.advanceTimersByTime(10_000);
		});
		expect(fen()).toBe(position(5));
		expect(screen.queryByTestId("review-pending")).toBeNull();
		expect(screen.getByTestId("review-forward")).toBeEnabled();
	});

	test("002 US7.2 review.step: Back and Forward move one half-move, replies included, and the list follows", () => {
		render(<Harness line={mistakeLine} />);
		tap("review-back");
		expect(fen()).toBe(position(4));
		expect(current()?.textContent).toBe("a6");
		expect(screen.getByTestId("animate").textContent).toBe("false");
		tap("review-back");
		expect(fen()).toBe(position(3));
		expect(current()?.textContent).toBe("Bb5");
		tap("review-forward");
		expect(fen()).toBe(position(4));
		expect(current()?.textContent).toBe("a6");
		expect(screen.getByTestId("animate").textContent).toBe("true");
	});

	test("002 US7.3 review.continuation: Forward from the last move steps into the continuation after a divider, and stops at its end", () => {
		render(<Harness line={mistakeLine} />);
		const chips = screen.getAllByTestId("review-move");
		expect(chips.map((c) => c.textContent)).toEqual([
			"Nf3",
			"Nc6",
			"Bb5",
			"a6",
			"Ba4",
			"Nf6",
			"O-O",
		]);
		const divider = screen.getByTestId("review-divider");
		// The divider sits between the Drill's last move and the continuation.
		expect(
			(chips[4] as Node).compareDocumentPosition(divider) &
				Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
		expect(
			divider.compareDocumentPosition(chips[5] as Node) &
				Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
		tap("review-forward");
		expect(fen()).toBe(position(6));
		expect(current()?.textContent).toBe("Nf6");
		tap("review-forward");
		expect(fen()).toBe(position(7));
		expect(screen.getByTestId("review-forward")).toBeDisabled();
		tap("review-forward");
		expect(fen()).toBe(position(7));
	});

	test("002 US7.4 review.replay: Replay shows the start, then each Forward plays one animated half-move, none by itself", () => {
		render(<Harness line={mistakeLine} />);
		tap("review-replay");
		expect(fen()).toBe(START);
		expect(current()).toBeUndefined();
		expect(screen.getByTestId("animate").textContent).toBe("false");
		expect(screen.getByTestId("review-back")).toBeDisabled();
		act(() => {
			jest.advanceTimersByTime(10_000);
		});
		expect(fen()).toBe(START);
		for (let i = 1; i <= 3; i++) {
			tap("review-forward");
			expect(fen()).toBe(position(i));
			expect(screen.getByTestId("animate").textContent).toBe("true");
		}
	});

	test("002 US7.5 review.move-list: tapping a move shows the position after it, with no animation", () => {
		render(<Harness line={mistakeLine} />);
		const chips = screen.getAllByTestId("review-move");
		fireEvent.click(chips[1] as HTMLElement);
		expect(fen()).toBe(position(2));
		expect(current()?.textContent).toBe("Nc6");
		expect(screen.getByTestId("animate").textContent).toBe("false");
		fireEvent.click(chips[6] as HTMLElement);
		expect(fen()).toBe(position(7));
	});

	test("002 US7.6 review.next: Next is on screen in every Review state and one tap moves on", () => {
		render(<Harness line={mistakeLine} />);
		const states = ["review-back", "review-replay", "review-forward"];
		for (const id of states) {
			tap(id);
			expect(screen.getByTestId("drill-next")).toBeEnabled();
		}
		tap("drill-next");
		expect(nexts).toBe(1);
		for (const id of [...states, "drill-next"]) {
			const button = screen.getByTestId(id);
			expect(button.className).toContain("min-h-");
		}
	});

	test("002 US7.7 review.continuation: a Puzzle Drill at its last move has no continuation; Forward changes nothing", () => {
		const puzzle: ReviewLine = {
			start: PUZZLE_START,
			moves: PUZZLE_MOVES,
			drillLength: PUZZLE_MOVES.length,
			continuation: null,
		};
		render(<Harness line={puzzle} />);
		const end = PUZZLE_END;
		expect(fen()).toBe(end);
		expect(screen.getByTestId("review-forward")).toBeDisabled();
		expect(screen.queryByTestId("review-divider")).toBeNull();
		tap("review-forward");
		expect(fen()).toBe(end);
		expect(current()?.textContent).toBe("Re8+");
	});

	test("002 US7.1 review.at-end: a new Drill opens the Review at its own end", () => {
		function Switcher() {
			const [line, setLine] = useState(mistakeLine);
			return (
				<>
					<button
						type="button"
						data-testid="switch"
						onClick={() =>
							setLine({
								start: PUZZLE_START,
								moves: PUZZLE_MOVES,
								drillLength: PUZZLE_MOVES.length,
								continuation: null,
							})
						}
					/>
					<Harness line={line} />
				</>
			);
		}
		render(<Switcher />);
		tap("review-replay");
		expect(fen()).toBe(START);
		tap("switch");
		expect(fen()).toBe(PUZZLE_END);
		expect(renders.some((r) => r.fen === PUZZLE_START)).toBe(false);
	});
});
