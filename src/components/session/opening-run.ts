/**
 * Opening Drills in the Session (plan 003, "Opening Drills"): when the
 * Session reaches its first unanswered Opening Drill item, it plays the
 * lines that cover every unanswered Opening Drill item at once, from move 1,
 * in the order `chooseLines` gives, White's tree first. Pure.
 */
import { openingDrillId, parseDrillId } from "#/domain/drill-id";
import { chooseLines } from "#/domain/opening-lines";
import type { EffectiveTree, Line } from "#/domain/repertoire-types";
import type { DrillId, SessionItem } from "#/domain/training-types";
import { type ItemKey, keyId, keyOf } from "./session-state";

export function isOpening(drillId: DrillId): boolean {
	return parseDrillId(drillId)?.kind === "opening";
}

/** The Drill IDs of a line's Player steps, in order. */
export function lineDrillIds(line: Line): DrillId[] {
	return line.steps
		.filter((s) => s.by === "player")
		.map((s) => s.drillId ?? openingDrillId(line.colour, s.positionKey, s.uci));
}

/**
 * The lines for the unanswered Opening Drill items that were not skipped,
 * and those items no line covers (their move left the tree since the plan
 * was made), which the Session skips.
 */
export function openingLines(
	items: readonly SessionItem[],
	trees: readonly EffectiveTree[],
	skipped: ReadonlySet<string>,
): { lines: Line[]; uncovered: ItemKey[] } {
	const open = items.filter(
		(i) => !i.answered && !skipped.has(keyId(i)) && isOpening(i.drillId),
	);
	const due = new Set(open.map((i) => i.drillId));
	const ordered = [...trees].sort((a, b) =>
		a.colour === b.colour ? 0 : a.colour === "white" ? -1 : 1,
	);
	const lines =
		due.size === 0 ? [] : ordered.flatMap((t) => chooseLines(t, due));
	const covered = new Set(lines.flatMap(lineDrillIds));
	return {
		lines,
		uncovered: open.filter((i) => !covered.has(i.drillId)).map(keyOf),
	};
}

/**
 * The plan item an Answer to `drillId` belongs to: its first unanswered
 * item, else any item of it. A Player move that is not due has no item;
 * its Answer is still recorded (US2.5), under a `due` key.
 */
export function itemFor(
	items: readonly SessionItem[],
	drillId: DrillId,
): ItemKey {
	const item =
		items.find((i) => i.drillId === drillId && !i.answered) ??
		items.find((i) => i.drillId === drillId);
	return item ? keyOf(item) : { drillId, reason: "due" };
}

/** The item a line stands for on the page: its first Player step in the plan. */
export function lineKey(
	items: readonly SessionItem[],
	line: Line,
	fallback: ItemKey,
): ItemKey {
	const ids = lineDrillIds(line);
	const open = ids.find((id) =>
		items.some((i) => i.drillId === id && !i.answered),
	);
	const any = open ?? ids.find((id) => items.some((i) => i.drillId === id));
	return any ? itemFor(items, any) : fallback;
}
