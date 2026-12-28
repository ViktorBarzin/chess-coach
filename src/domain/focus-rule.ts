/**
 * The Focus play rules (plan 002, "Focus play rules"). Stub: the domain
 * owner fills it.
 */
import type { DrillKind, FocusRule } from "./training-types";
import type { Candidate } from "./types";

/** The rule a Drill of `kind` is played under while the Focus is `focus`. */
export function focusRuleFor(
	_kind: DrillKind,
	_focus: Candidate | null,
): FocusRule {
	throw new Error("002: not built yet");
}

/**
 * A Missed Wins play-out so far. `winChances` is the Player's win chance
 * after each of their play-out moves.
 */
export function playoutVerdict(
	_winChances: readonly number[],
): "continue" | "solved" | "failed" {
	throw new Error("002: not built yet");
}
