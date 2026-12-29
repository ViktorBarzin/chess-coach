import { describe, expect, test } from "bun:test";

import type { SessionItem } from "#/domain/training-types";
import {
	boardMissing,
	estimateMinutes,
	itemAt,
	keyId,
	nextOpen,
	progressOf,
	type SaveState,
	saveStateOf,
} from "./session-state";

const item = (
	drillId: string,
	reason: SessionItem["reason"],
	answered = false,
): SessionItem => ({ drillId, reason, answered });

describe("saveStateOf", () => {
	test("log.saved-after-disk: an Answer shows saved only when its own save settles", () => {
		const saving: SaveState = { attempt: "a1", state: "saving" };
		expect(saveStateOf(saving, "a1", "saved")).toEqual({
			attempt: "a1",
			state: "saved",
		});
		expect(saveStateOf(saving, "a1", "failed")).toEqual({
			attempt: "a1",
			state: "failed",
		});
	});

	test("an earlier Answer's save never marks a later one, or a new board, as saved", () => {
		const later: SaveState = { attempt: "a2", state: "saving" };
		expect(saveStateOf(later, "a1", "saved")).toBe(later);
		expect(saveStateOf(null, "a1", "saved")).toBeNull();
	});
});

describe("nextOpen", () => {
	const items = [
		item("m:1:3", "due", true),
		item("m:1:5", "new"),
		item("p:x", "new", true),
		item("p:y", "focus"),
		item("m:1:3", "retry"),
	];

	test("with no current item, the first unanswered one", () => {
		expect(nextOpen(items, null)).toEqual({ drillId: "m:1:5", reason: "new" });
	});

	test("the first unanswered item after the current one, so Drills that joined after it come next", () => {
		expect(nextOpen(items, { drillId: "m:1:5", reason: "new" })).toEqual({
			drillId: "p:y",
			reason: "focus",
		});
	});

	test("a retry of the same Drill is a separate item", () => {
		expect(nextOpen(items, { drillId: "p:y", reason: "focus" })).toEqual({
			drillId: "m:1:3",
			reason: "retry",
		});
	});

	test("wraps to an earlier unanswered item when none is left after the current one", () => {
		expect(nextOpen(items, { drillId: "m:1:3", reason: "retry" })).toEqual({
			drillId: "m:1:5",
			reason: "new",
		});
	});

	test("a skipped item is never offered again, so Skip on the only open item ends the visit", () => {
		const only = [item("a", "due", true), item("m:1:5", "new")];
		const skipped = new Set([keyId({ drillId: "m:1:5", reason: "new" })]);
		expect(
			nextOpen(only, { drillId: "m:1:5", reason: "new" }, skipped),
		).toBeNull();
		expect(nextOpen(only, null, skipped)).toBeNull();
	});

	test("null when every item is answered", () => {
		expect(
			nextOpen([item("a", "due", true)], { drillId: "a", reason: "due" }),
		).toBeNull();
	});
});

test("itemAt finds the item by Drill and reason, null once it left the plan", () => {
	const items = [item("a", "new", true), item("a", "retry")];
	expect(itemAt(items, { drillId: "a", reason: "retry" })).toEqual(
		items[1] ?? null,
	);
	expect(itemAt(items, { drillId: "b", reason: "new" })).toBeNull();
});

test("progressOf counts answered items out of all", () => {
	expect(
		progressOf([item("a", "due", true), item("b", "new"), item("c", "new")]),
	).toEqual({ answered: 1, total: 3 });
});

test("estimateMinutes rounds to whole minutes and shows at least 1 for a non-empty Session", () => {
	expect(estimateMinutes(900)).toBe(15);
	expect(estimateMinutes(20)).toBe(1);
	expect(estimateMinutes(0)).toBe(0);
});

describe("boardMissing", () => {
	const id = "m:g1:12";
	const settled = { failed: false, fetching: false };

	test("a failed board fetch for the current Drill is missing, so the Session offers Retry", () => {
		expect(
			boardMissing(id, [id], { ...settled, failed: true, got: undefined }),
		).toBe(true);
	});

	test("a fetch that came back without the Drill's board is missing", () => {
		expect(
			boardMissing(id, [id], { ...settled, got: [{ id: "m:g2:4" }] }),
		).toBe(true);
	});

	test("a board still on its way, or one that arrived, is not missing", () => {
		expect(boardMissing(id, [id], { ...settled, got: undefined })).toBe(false);
		expect(
			boardMissing(id, [id], { failed: true, fetching: true, got: undefined }),
		).toBe(false);
		expect(boardMissing(id, [id], { ...settled, got: [{ id }] })).toBe(false);
		expect(
			boardMissing(id, [], { ...settled, failed: true, got: undefined }),
		).toBe(false);
	});
});
