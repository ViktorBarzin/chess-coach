/**
 * Plays one Mistake or Puzzle Drill on the device: the board, the Focus
 * rule, the verdict and the line replay (plan 002, "Focus play rules").
 * Stub: the drill-player owner fills it.
 */
import type {
	AnswerPayload,
	DrillId,
	FocusRule,
	PuzzleInfo,
} from "#/domain/training-types";
import type { MistakeDrillView } from "#/lib/views";

/** A Drill the board can play. Opening Drills come with spec 003. */
export type PlayableDrill =
	| { kind: "mistake"; id: DrillId; mistake: MistakeDrillView }
	| { kind: "puzzle"; id: DrillId; puzzle: PuzzleInfo };

export interface DrillPlayerProps {
	drill: PlayableDrill;
	/** The Focus rule this Drill is played under (`focusRuleFor`). */
	rule: FocusRule;
	/** Win chance at or above which a Missed Wins play-out starts. */
	winningLine: number;
	/** Called once with the Answer when the verdict is known. */
	onAnswer: (answer: AnswerPayload) => void;
	/** The Player moves on after the verdict and line replay. */
	onNext: () => void;
}

export function DrillPlayer(_props: DrillPlayerProps) {
	return null;
}
