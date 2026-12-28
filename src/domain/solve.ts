/**
 * Judging a move (plan 002, "Solve"). Stub: the domain owner fills it.
 */
import type { Grade, MoveScore, PuzzleInfo } from "./training-types";
import type { Colour } from "./types";

/**
 * `solve.within-5-points`, `schedule.grades`: `gap` is the best move's
 * win chance minus the played move's, for `colour`.
 */
export function judgeMistake(
	_moveEvals: readonly MoveScore[],
	_played: string,
	_colour: Colour,
): { solved: boolean; grade: Grade; best: string; gap: number } {
	throw new Error("002: not built yet");
}

/**
 * `solve.puzzle-moves`: `step` indexes the Player's move in the solution,
 * `fen` is the position the Player moved in.
 */
export function judgePuzzleStep(
	_puzzle: PuzzleInfo,
	_step: number,
	_played: string,
	_fen: string,
): "continue" | "solved" | "failed" {
	throw new Error("002: not built yet");
}
