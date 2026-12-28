/**
 * Pure helpers of the Session page: which item is on the board, which comes
 * next, and the Answers the device knows before the server echoes them back.
 * The plan itself comes from `buildSession` (src/domain/session.ts).
 */
import type {
	AnswerFact,
	AnswerPayload,
	DrillId,
	SessionItem,
	SessionReason,
} from "#/domain/training-types";

/**
 * One item of the plan. A Drill missed today appears twice, once as a
 * `retry`, so the Drill ID alone does not name an item.
 */
export interface ItemKey {
	drillId: DrillId;
	reason: SessionReason;
}

function sameItem(item: SessionItem, key: ItemKey): boolean {
	return item.drillId === key.drillId && item.reason === key.reason;
}

export function keyOf(item: SessionItem): ItemKey {
	return { drillId: item.drillId, reason: item.reason };
}

/** The server's Answers plus the ones this tab gave that it has not echoed yet. */
export function mergeAnswers(
	server: readonly AnswerFact[],
	local: readonly AnswerFact[],
): readonly AnswerFact[] {
	if (local.length === 0) return server;
	const known = new Set(server.map((a) => a.id));
	const extra = local.filter((a) => !known.has(a.id));
	return extra.length === 0 ? server : [...server, ...extra];
}

export function itemAt(
	items: readonly SessionItem[],
	key: ItemKey,
): SessionItem | null {
	return items.find((item) => sameItem(item, key)) ?? null;
}

/**
 * The item to play after `current`: the first unanswered one after it, so
 * Drills that joined after the current one come next
 * (`firstrun.mistakes-join`), else the first unanswered one anywhere.
 */
export function nextOpen(
	items: readonly SessionItem[],
	current: ItemKey | null,
): ItemKey | null {
	const at = current ? items.findIndex((i) => sameItem(i, current)) : -1;
	const after = items.slice(at + 1).find((i) => !i.answered);
	const found = after ?? items.find((i) => !i.answered);
	return found ? keyOf(found) : null;
}

export function progressOf(items: readonly SessionItem[]): {
	answered: number;
	total: number;
} {
	return {
		answered: items.filter((i) => i.answered).length,
		total: items.length,
	};
}

/** Whole minutes for the header; at least 1 for a Session with any time in it. */
export function estimateMinutes(seconds: number): number {
	if (seconds <= 0) return 0;
	return Math.max(1, Math.round(seconds / 60));
}

/** What the scheduler and the Session builder need of an Answer just given. */
export function answerFact(
	answer: AnswerPayload,
	id: string,
	madeAt: string,
): AnswerFact {
	return {
		id,
		drillId: answer.drillId,
		madeAt,
		grade: answer.grade,
		ms: answer.ms,
	};
}
