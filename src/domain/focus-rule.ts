/**
 * The Focus play rules (plan 002, "Focus play rules"). The drill player
 * applies them; these decide which rule is in effect and how a Missed Wins
 * play-out ends.
 */
import {
	type DrillKind,
	type FocusRule,
	PLAYOUT_MAX_MOVES,
	PLAYOUT_TARGET,
} from "./training-types";
import type { Candidate } from "./types";

/** A game-phase Focus changes the Session's contents, not how a Drill is played. */
const RULE: Record<Candidate, FocusRule> = {
	rushed: "rushed_wait",
	time_trouble: "clock",
	missed_wins: "playout",
	opening: "none",
	middlegame: "none",
	endgame: "none",
};

/**
 * The rule a Drill of `kind` is played under while the Focus is `focus`.
 * No rule applies to Opening Drills (`focus-rule.not-openings`).
 */
export function focusRuleFor(
	kind: DrillKind,
	focus: Candidate | null,
): FocusRule {
	if (kind === "opening" || focus === null) return "none";
	return RULE[focus];
}

/**
 * A Missed Wins play-out so far (`focus-rule.missed-wins-playout`).
 * `winChances` is the Player's win chance after each of their play-out moves.
 */
export function playoutVerdict(
	winChances: readonly number[],
): "continue" | "solved" | "failed" {
	const counted = winChances.slice(0, PLAYOUT_MAX_MOVES);
	if (counted.some((w) => w >= PLAYOUT_TARGET)) return "solved";
	return counted.length >= PLAYOUT_MAX_MOVES ? "failed" : "continue";
}
