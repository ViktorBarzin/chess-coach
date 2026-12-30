/**
 * The Review after a Drill (plan 002, "Review"): step through the moves on
 * the board and on into the continuation, by hand only. Shared by Mistake,
 * Puzzle and Opening Drills (003 `opening-drill.review`). Board-less: the
 * Session page owns the one board and shows `ReviewState.fen`.
 */
import { type JSX, useEffect, useMemo, useRef, useState } from "react";
import { uciToSan } from "#/components/format";
import { Button } from "#/components/ui/button";
import { linePositions } from "./moves";

/** What the Review steps through. */
export interface ReviewLine {
	/** The position the Drill started from. */
	start: string;
	/** UCI, every half-move played on the board from `start`. */
	moves: readonly string[];
	/** Half-moves of `moves` the Review opens after (`review.at-end`). */
	drillLength: number;
	/**
	 * UCI after `moves` (`review.continuation`): "pending" while the device
	 * engine searches, null when there is none (a Puzzle Drill).
	 */
	continuation: readonly string[] | "pending" | null;
}

/** The Review's position and its controls. */
export interface ReviewState {
	/** Half-moves applied from `start` over `moves ++ continuation`. */
	at: number;
	/** Half-moves there are to step through. */
	total: number;
	/** The position at `at`. */
	fen: string;
	/** UCI of the move that reached `at`, for the board's highlight. */
	lastMove: string | null;
	/** True only right after Forward: the board animates that move (`review.step`). */
	animate: boolean;
	canBack: boolean;
	canForward: boolean;
	back(): void;
	forward(): void;
	replay(): void;
	/** A tap on the move list: `index` half-moves from `start`. */
	goTo(index: number): void;
}

function fullLine(
	moves: readonly string[],
	continuation: ReviewLine["continuation"],
): readonly string[] {
	return Array.isArray(continuation) ? [...moves, ...continuation] : moves;
}

interface Cursor {
	start: string;
	moves: readonly string[];
	at: number;
	animate: boolean;
}

/**
 * The Review's cursor. It opens at `drillLength` and moves only when a
 * control is tapped; a new Drill (another `start` or `moves` array) opens
 * it again at its end. The continuation arriving changes nothing on the
 * board.
 */
export function useReview(line: ReviewLine): ReviewState {
	const fresh = (): Cursor => ({
		start: line.start,
		moves: line.moves,
		at: line.drillLength,
		animate: false,
	});
	const [stored, setCursor] = useState<Cursor>(fresh);
	let cursor = stored;
	if (cursor.start !== line.start || cursor.moves !== line.moves) {
		// Reset during render, so the old Drill's index never reaches the board.
		cursor = fresh();
		setCursor(cursor);
	}
	const { moves, continuation } = line;
	const all = useMemo(
		() => fullLine(moves, continuation),
		[moves, continuation],
	);
	const positions = useMemo(
		() => linePositions(line.start, all),
		[line.start, all],
	);
	const total = all.length;
	const at = Math.min(cursor.at, total);
	const move = (next: number, animate: boolean) =>
		setCursor((c) => ({
			...c,
			at: Math.max(0, Math.min(total, next)),
			animate,
		}));
	return {
		at,
		total,
		fen: positions[at] ?? line.start,
		lastMove: at > 0 ? (all[at - 1] ?? null) : null,
		animate: cursor.animate,
		canBack: at > 0,
		canForward: at < total,
		back: () => move(at - 1, false),
		forward: () => {
			if (at < total) move(at + 1, true);
		},
		replay: () => move(0, false),
		goTo: (index) => move(index, false),
	};
}

/** "12." before White's moves, "12..." before a first move by Black. */
function moveLabels(start: string, count: number): (string | null)[] {
	const [, side, , , , full] = start.split(" ");
	let number = Number(full ?? "1");
	let white = side !== "b";
	const labels: (string | null)[] = [];
	for (let i = 0; i < count; i++) {
		labels.push(white ? `${number}.` : i === 0 ? `${number}...` : null);
		if (!white) number++;
		white = !white;
	}
	return labels;
}

const STEP =
	"min-h-11 min-w-11 flex-1 rounded-xl bg-well text-ink hover:bg-well/80";

/**
 * The Review's controls (`review.move-list`, `review.step`,
 * `review.replay`, `review.next`): a move list that fills the height left
 * and scrolls inside itself, one row of Back, Replay and Forward, and Next,
 * which is always there.
 */
export function ReviewControls(props: {
	line: ReviewLine;
	review: ReviewState;
	onNext: () => void;
	className?: string;
}): JSX.Element {
	const { line, review } = props;
	const sans = uciToSan(line.start, [
		...fullLine(line.moves, line.continuation),
	]);
	const labels = moveLabels(line.start, sans.length);
	const drillMoves = line.moves.length;
	const hasContinuation =
		line.continuation === "pending" ||
		(Array.isArray(line.continuation) && line.continuation.length > 0);
	const list = useRef<HTMLOListElement>(null);
	const at = review.at;
	useEffect(() => {
		const current = list.current?.querySelector(`[data-index="${at}"]`);
		// Keeps the move on the board in view inside the list, never the page.
		// Measured against the list itself: offsetTop would count from the
		// nearest positioned ancestor, which is the page's <main>.
		const box = list.current;
		if (current instanceof HTMLElement && box) {
			const top =
				current.getBoundingClientRect().top -
				box.getBoundingClientRect().top +
				box.scrollTop;
			box.scrollTop = top - box.clientHeight / 2;
		}
	}, [at]);

	const chip = (san: string, i: number) => {
		const index = i + 1;
		const engine = i >= drillMoves;
		return (
			<li key={index} className="flex items-center">
				{i === drillMoves && hasContinuation ? (
					<span
						data-testid="review-divider"
						aria-hidden="true"
						className="mx-1 h-6 border-l border-rule"
					/>
				) : null}
				{labels[i] ? (
					<span className="pl-1 text-ink-soft text-sm">{labels[i]}</span>
				) : null}
				<button
					type="button"
					data-testid="review-move"
					data-index={index}
					aria-current={review.at === index ? "step" : undefined}
					onClick={() => review.goTo(index)}
					// The weight never depends on the current chip, so stepping
					// does not move the chips after it (002 layout.no-shift).
					className={`flex min-h-9 items-center rounded-md px-2 text-base ${
						engine ? "" : "font-semibold"
					} ${
						review.at === index
							? "bg-club text-on-club"
							: engine
								? "text-ink-soft"
								: "text-ink"
					}`}
				>
					{san}
				</button>
			</li>
		);
	};

	return (
		<div className={`flex h-full flex-col gap-2 ${props.className ?? ""}`}>
			<ol
				ref={list}
				data-testid="review-moves"
				aria-label="Moves"
				// 5rem, less what the status line's extra lines take (drill-frame).
				className="flex min-h-0 flex-1 flex-wrap content-start items-center overflow-y-auto"
			>
				{sans.map(chip)}
				{line.continuation === "pending" ? (
					<li className="flex items-center">
						{drillMoves === sans.length ? (
							<span
								data-testid="review-divider"
								aria-hidden="true"
								className="mx-1 h-6 border-l border-rule"
							/>
						) : null}
						<span data-testid="review-pending" className="px-2 text-ink-soft">
							Engine line...
						</span>
					</li>
				) : null}
			</ol>
			<div className="flex gap-2">
				<Button
					variant="ghost"
					data-testid="review-back"
					className={STEP}
					disabled={!review.canBack}
					onClick={review.back}
				>
					Back
				</Button>
				<Button
					variant="ghost"
					data-testid="review-replay"
					className={STEP}
					disabled={!review.canBack}
					onClick={review.replay}
				>
					Replay
				</Button>
				<Button
					variant="ghost"
					data-testid="review-forward"
					className={STEP}
					disabled={!review.canForward}
					onClick={review.forward}
				>
					Forward
				</Button>
			</div>
			<Button
				data-testid="drill-next"
				className="min-h-12 w-full rounded-xl bg-club text-base text-on-club hover:bg-club/90"
				onClick={props.onNext}
			>
				Next
			</Button>
		</div>
	);
}
