/**
 * The Review after a Drill (plan 002, "Review"): step through the Player's
 * moves and the continuation, shared by Mistake, Puzzle and Opening Drills
 * (003 `opening-drill.review`).
 */
import type { JSX } from "react";
import type { DrillKind } from "#/domain/training-types";

/** What the Review steps through. */
export interface ReviewLine {
	kind: DrillKind;
	/** The position the Drill started from. */
	start: string;
	/** UCI, every half-move played on the board from `start`. */
	moves: string[];
	/** Half-moves of `moves` that belong to the Drill; the Review opens there (`review.at-end`). */
	drillLength: number;
	/** UCI after `moves`; [] when there is none, filled in when the device engine's line arrives. */
	continuation: string[];
}

/** The Review's position and its controls. */
export interface ReviewState {
	/** Index into `moves ++ continuation`: half-moves played from `start`. */
	at: number;
	/** The position at `at`. */
	fen: string;
	/** The last move played to reach `at`, for the board's highlight. */
	lastMove: { from: string; to: string } | null;
	/** True only when Forward played the move to `at` (`review.step`). */
	animate: boolean;
	canBack: boolean;
	canForward: boolean;
	back(): void;
	forward(): void;
	replay(): void;
	/** A tap on the move list. */
	goTo(at: number): void;
}

export function useReview(_line: ReviewLine): ReviewState {
	throw new Error("not built yet");
}

/** The move list and the row of Back, Replay and Forward (`review.move-list`). */
export function ReviewControls(_props: {
	line: ReviewLine;
	review: ReviewState;
	className?: string;
}): JSX.Element {
	throw new Error("not built yet");
}
