import { describe, expect, test } from "bun:test";

import type {
	AnswerFact,
	AnswerPayload,
	SessionItem,
} from "#/domain/training-types";
import {
	answerFact,
	boardMissing,
	estimateMinutes,
	itemAt,
	keyId,
	mergeAnswers,
	nextOpen,
	progressOf,
} from "./session-state";

const item = (
	drillId: string,
	reason: SessionItem["reason"],
	answered = false,
): SessionItem => ({ drillId, reason, answered });

const fact = (id: string, drillId: string, madeAt: string): AnswerFact => ({
	id,
	drillId,
	madeAt,
	grade: "good",
	ms: 1000,
});

describe("mergeAnswers", () => {
	test("keeps one copy of an Answer the server already has, and adds the ones it does not", () => {
		const server = [fact("a", "m:1:3", "2026-12-28T10:00:00Z")];
		const local = [
			fact("a", "m:1:3", "2026-12-28T10:00:00Z"),
			fact("b", "p:x", "2026-12-28T10:01:00Z"),
		];
		expect(mergeAnswers(server, local).map((f) => f.id)).toEqual(["a", "b"]);
	});

	test("returns the server list itself when nothing is local, so memos stay stable", () => {
		const server = [fact("a", "m:1:3", "2026-12-28T10:00:00Z")];
		expect(mergeAnswers(server, [])).toBe(server);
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

test("answerFact keeps what the scheduler needs of an Answer", () => {
	const answer: AnswerPayload = {
		drillId: "p:x",
		moves: ["e2e4"],
		ms: 4200,
		solved: false,
		grade: "again",
		rule: "none",
	};
	expect(answerFact(answer, "id-1", "2026-12-28T10:00:00.000Z")).toEqual({
		id: "id-1",
		drillId: "p:x",
		madeAt: "2026-12-28T10:00:00.000Z",
		grade: "again",
		ms: 4200,
	});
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
