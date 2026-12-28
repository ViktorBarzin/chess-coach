/**
 * FSRS over one Drill's Answers (plan 002, "Scheduler"). A pure function of
 * the Answers, so the device and the server get the same date
 * (`schedule.fsrs`, `schedule.same-result`).
 *
 * ts-fsrs 6 marks `fsrs()` and `next()` deprecated in favour of
 * `DefaultScheduler`, which is async and defaults to FSRS-7. The plan fixes
 * the synchronous FSRS-6 fold below; the golden file pins its dates, so a
 * move to the new API must keep every date or bump SCHEDULER_VERSION.
 */
import {
	type Card,
	createEmptyCard,
	type Grade as FsrsGrade,
	fsrs,
	generatorParameters,
	Rating,
} from "ts-fsrs";
import type { AnswerFact, Grade } from "./training-types";

/** Bumped with the golden file whenever any output for the same input changes. */
export const SCHEDULER_VERSION = 1;

const scheduler = fsrs(
	generatorParameters({
		request_retention: 0.9,
		enable_fuzz: false,
		enable_short_term: true,
	}),
);

const RATING: Record<Grade, FsrsGrade> = {
	again: Rating.Again,
	hard: Rating.Hard,
	good: Rating.Good,
};

/** Answers in the order the scheduler folds them: by `madeAt`, then `id`. */
export function answerOrder(a: AnswerFact, b: AnswerFact): number {
	return Date.parse(a.madeAt) - Date.parse(b.madeAt) || compareIds(a.id, b.id);
}

function compareIds(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The next date of a Drill from its Answers alone. A Drill with no Answers
 * is new and has no date, so `answers` must not be empty.
 */
export function replay(answers: readonly AnswerFact[]): {
	due: Date;
	state: unknown;
} {
	// Parse each instant once; the fold runs for every Drill in a Session.
	const sorted = answers
		.map((a) => ({ a, at: Date.parse(a.madeAt) }))
		.sort((x, y) => x.at - y.at || compareIds(x.a.id, y.a.id));
	const first = sorted[0];
	if (first === undefined) {
		throw new Error("replay: a Drill with no Answers is new and has no date");
	}
	let card: Card = createEmptyCard(new Date(first.at));
	for (const { a, at } of sorted) {
		card = scheduler.next(card, new Date(at), RATING[a.grade]).card;
	}
	return { due: card.due, state: card };
}

/** Whether a Drill is due at `at`. A Drill with no Answers is new, not due. */
export function isDue(answers: readonly AnswerFact[], at: Date): boolean {
	if (answers.length === 0) return false;
	return replay(answers).due.getTime() <= at.getTime();
}
