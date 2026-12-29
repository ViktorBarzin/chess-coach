/**
 * The Combination's line and its judging (plan 002, "Combination";
 * ADR 0004). Pure: positions on the stored line are judged on the stored
 * scores with `judgeMistake`; a position off the line is the device
 * engine's to judge (`combo.off-line`).
 */
import type { MistakeDrillView } from "#/lib/views";
import type { ComboStep, MoveScore } from "./training-types";
import type { Colour } from "./types";

/** The position of a later Combination move, the Player to move. */
export type ComboPosition =
	/** On the stored line: judged by `judgeComboMove`. */
	| { on: "line"; step: ComboStep; fen: string; moveEvals: MoveScore[] }
	/** Off the line: the device engine supplies the reply and judges. */
	| { on: "device"; step: ComboStep; fen: string };

/**
 * `combo.after-first-move`: Player moves the Drill asks for on the line,
 * the first included: 1 when the checks are absent (`combo.checks-pending`),
 * else `min(COMBO_MAX_MOVES, combination.length)`.
 */
export function comboAsked(_view: MistakeDrillView): 1 | 2 | 3 {
	throw new Error("not built yet");
}

/**
 * The next position the Player moves in, given the Player's moves so far in
 * this showing (the first included), or "end" when the Combination is over.
 */
export function nextPosition(
	_view: MistakeDrillView,
	_played: readonly string[],
): ComboPosition | "end" {
	throw new Error("not built yet");
}

/**
 * `combo.within-5-points` on the line: one Try at a stored step, judged as
 * `judgeMistake` judges the first move.
 */
export function judgeComboMove(
	_position: Extract<ComboPosition, { on: "line" }>,
	_played: string,
	_colour: Colour,
): { right: boolean; best: boolean; bestUci: string; gap: number } {
	throw new Error("not built yet");
}

/**
 * `review.continuation` from stored data: `tailPv` when the final position
 * is the line's, the `pv` after the best move when the Drill asked for one
 * move and the final position follows it, else null (the device engine's
 * line is used).
 */
export function storedContinuation(
	_view: MistakeDrillView,
	_played: readonly string[],
): string[] | null {
	throw new Error("not built yet");
}
