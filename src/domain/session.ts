/**
 * Today's Session, derived and never stored (plan 002, "Session"). Stub:
 * the domain owner fills it.
 */
import type {
	AnswerFact,
	DrillInfo,
	LocalDay,
	SessionInput,
	SessionPlan,
} from "./training-types";
import type { Candidate } from "./types";

/** The day holding `now` in `timeZone` (`session.daily`). */
export function localDay(_now: Date, _timeZone: string): LocalDay {
	throw new Error("002: not built yet");
}

/** The median time of the last 200 Answers, the default with none. */
export function secondsPerDrill(_answers: readonly AnswerFact[]): number {
	throw new Error("002: not built yet");
}

/** Whether a Drill counts toward the Focus `focus`. */
export function matchesFocus(_drill: DrillInfo, _focus: Candidate): boolean {
	throw new Error("002: not built yet");
}

export function buildSession(_input: SessionInput): SessionPlan {
	throw new Error("002: not built yet");
}
