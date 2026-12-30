/**
 * The Drill player (plan 002, "Solve", "Combination", "Review" and "Focus
 * play rules"). The Session page uses `useDrillPlayer` and its one
 * `DrillFrame`, so the board stays mounted from one Drill to the next
 * (`layout.no-shift`); `DrillPlayer` renders one Drill alone in its own
 * frame.
 */
import type { AnswerPayload } from "#/domain/training-types";
import type { Candidate } from "#/domain/types";
import { DrillFrame } from "./drill-frame";
import type { PlayableDrill } from "./drill-run";
import { useDrillPlayer } from "./use-drill-player";

export { DrillFrame, type FrameView } from "./drill-frame";
export {
	type PlayableDrill,
	PUZZLE_INTRO_MS,
	PUZZLE_REPLY_MS,
	TAKE_BACK_MS,
	THINKING_MESSAGE,
	WRONG_TRY_MESSAGE,
} from "./drill-run";
export { type DrillPlayerInput, useDrillPlayer } from "./use-drill-player";

export interface DrillPlayerProps {
	drill: PlayableDrill;
	/** The Focus this week; the rule is `focusRuleFor(drill.kind, focus)`. */
	focus: Candidate | null;
	/** Win chance at or above which a Missed Wins play-out starts. */
	winningLine: number;
	/** Called once per showing, with the Answer, as soon as its grade is final. */
	onAnswer: (answer: AnswerPayload) => void;
	/** The Player moves on from the Review. */
	onNext: () => void;
}

/** One Drill in its own frame. */
export function DrillPlayer(props: DrillPlayerProps) {
	const view = useDrillPlayer({ key: props.drill.id, ...props });
	if (!view) return null;
	return (
		<div className="flex h-[48rem] flex-col">
			<DrillFrame view={view} />
		</div>
	);
}
