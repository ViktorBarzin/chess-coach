/**
 * Test helpers for the training server modules: today's Session built from a
 * TrainingView the way the device builds it, and Answer entries. Only
 * *.test.ts files import this.
 */
import { buildSession, localDay, sessionInput } from "#/domain/session";
import type {
	AnswerPayload,
	Grade,
	SessionPlan,
} from "#/domain/training-types";
import type { TrainingView } from "#/lib/views";
import type { AnswerEntry } from "#/server/answers.server";

/** Today's Session from `view`, as the device builds it. */
export function sessionFrom(
	view: TrainingView,
	playerId: string,
	now: Date,
	more = 0,
): SessionPlan {
	return buildSession(
		sessionInput(view, localDay(now, view.timeZone), { seed: playerId, more }),
	);
}

let counter = 0;

/** A uuid-shaped id, distinct per call. */
export function entryId(): string {
	counter += 1;
	return `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`;
}

/** An Answer entry for `drillId`, Solved with the best move unless told otherwise. */
export function answerEntry(
	drillId: string,
	madeAt: Date,
	opts: { grade?: Grade; moves?: string[]; id?: string } = {},
): AnswerEntry & { payload: AnswerPayload } {
	const grade = opts.grade ?? "good";
	return {
		id: opts.id ?? entryId(),
		madeAt,
		deviceId: "phone",
		payload: {
			drillId,
			moves: opts.moves ?? ["g1f3"],
			ms: 4200,
			solved: grade !== "again",
			grade,
			rule: "none",
		},
	};
}
