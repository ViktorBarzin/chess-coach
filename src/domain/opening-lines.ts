/**
 * Opening Drill lines (plan 003, "Opening Drills"): which lines a Session
 * plays to cover the due Opening Drills, and how a Player move in a line is
 * judged. Pure and client-safe.
 */
import type { EffectiveTree, Line, LineJudgement } from "./repertoire-types";
import type { DrillId } from "./training-types";

/** The fewest lines from move 1 that cover every due Opening Drill (`opening-drill.cover-due`). */
export function chooseLines(
	_tree: EffectiveTree,
	_dueIds: ReadonlySet<DrillId>,
): Line[] {
	throw new Error("003: not built yet");
}

/** Solved only when `played` is the Repertoire move (`opening-drill.solve`). */
export function judgeLineMove(
	_line: Line,
	_step: number,
	_played: string,
): LineJudgement {
	throw new Error("003: not built yet");
}
