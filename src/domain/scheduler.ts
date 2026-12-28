/**
 * FSRS over one Drill's Answers (plan 002, "Scheduler"). A pure function of
 * the Answers, so the device and the server get the same date
 * (`schedule.fsrs`, `schedule.same-result`). Stub: the domain owner fills it.
 */
import type { AnswerFact } from "./training-types";

/** Bumped with the golden file whenever any output for the same input changes. */
export const SCHEDULER_VERSION = 1;

export function replay(_answers: readonly AnswerFact[]): {
	due: Date;
	state: unknown;
} {
	throw new Error("002: not built yet");
}

export function isDue(_answers: readonly AnswerFact[], _at: Date): boolean {
	throw new Error("002: not built yet");
}
