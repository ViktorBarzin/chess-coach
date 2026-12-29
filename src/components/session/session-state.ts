/**
 * Pure helpers of the Session page: which item is on the board, which comes
 * next, and whether the latest Answer is saved on the device.
 * The plan itself comes from `buildSession` (src/domain/session.ts).
 */
import type {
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

/** One string per item, for sets of items (answered here, skipped). */
export function keyId(key: ItemKey): string {
	return `${key.drillId}/${key.reason}`;
}

export function keyOf(item: SessionItem): ItemKey {
	return { drillId: item.drillId, reason: item.reason };
}

export function itemAt(
	items: readonly SessionItem[],
	key: ItemKey,
): SessionItem | null {
	return items.find((item) => sameItem(item, key)) ?? null;
}

/**
 * The item to play after `current`: the first open one after it, so
 * Drills that joined after the current one come next
 * (`firstrun.mistakes-join`), else the first open one anywhere. An item is
 * open when it is unanswered and was not skipped on this visit (its board
 * would not load); null means nothing is left to play on this visit.
 */
export function nextOpen(
	items: readonly SessionItem[],
	current: ItemKey | null,
	skipped: ReadonlySet<string> = new Set(),
): ItemKey | null {
	const open = (i: SessionItem) => !i.answered && !skipped.has(keyId(i));
	const at = current ? items.findIndex((i) => sameItem(i, current)) : -1;
	const found = items.slice(at + 1).find(open) ?? items.find(open);
	return found ? keyOf(found) : null;
}

/**
 * True when the board of Mistake Drill `id` was asked for and that fetch
 * settled without it: it failed, or the Drill is gone (retired by cleanup
 * since the view loaded). The Session then offers Retry and Skip instead of
 * waiting on a board that is not coming.
 */
export function boardMissing(
	id: string,
	requested: readonly string[],
	fetch: {
		failed: boolean;
		fetching: boolean;
		got: readonly { id: string }[] | undefined;
	},
): boolean {
	if (!requested.includes(id) || fetch.fetching) return false;
	if (fetch.failed) return true;
	return fetch.got !== undefined && !fetch.got.some((m) => m.id === id);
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

/**
 * The save of the latest Answer on the board (`log.saved-after-disk`):
 * "saving" until the device's store has it, then "saved" or "failed".
 * `attempt` tells one Answer's save from the next one's.
 */
export interface SaveState {
	attempt: string;
	state: "saving" | "saved" | "failed";
}

/**
 * The state after the save `attempt` settled: unchanged when a later
 * Answer, or a new board, has taken its place, so an old save never marks
 * a newer Answer as saved.
 */
export function saveStateOf(
	current: SaveState | null,
	attempt: string,
	state: "saved" | "failed",
): SaveState | null {
	return current?.attempt === attempt ? { attempt, state } : current;
}
