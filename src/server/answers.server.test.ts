import { describe, expect, test } from "bun:test";

import type { AnswerPayload } from "#/domain/training-types";

import { answerPayloadSchema } from "./answers.server";

const OLD_SHAPE: AnswerPayload = {
	drillId: "m:g1:20",
	moves: ["e2e4"],
	ms: 3200,
	solved: true,
	grade: "good",
	rule: "none",
};

describe("answerPayloadSchema", () => {
	test("002 US1.15 answer.records: an Answer written before wrongTry, hints and shown parses unchanged", () => {
		const timed: AnswerPayload = {
			...OLD_SHAPE,
			solved: false,
			grade: "again",
			timedOut: true,
		};
		expect(answerPayloadSchema.parse(OLD_SHAPE)).toEqual(OLD_SHAPE);
		expect(answerPayloadSchema.parse(timed)).toEqual(timed);
	});

	test("002 US1.15 answer.records: an Answer with wrongTry, hints and shown parses", () => {
		const tried: AnswerPayload = {
			...OLD_SHAPE,
			moves: ["d2d4"],
			solved: false,
			grade: "again",
			wrongTry: true,
			hints: 2,
			shown: true,
		};
		expect(answerPayloadSchema.parse(tried)).toEqual(tried);
		expect(answerPayloadSchema.parse({ ...OLD_SHAPE, hints: 1 }).hints).toBe(1);
	});

	test("002 US1.15 answer.records: an unknown key and hints 3 are refused", () => {
		expect(
			answerPayloadSchema.safeParse({ ...OLD_SHAPE, tries: 2 }).success,
		).toBe(false);
		expect(
			answerPayloadSchema.safeParse({ ...OLD_SHAPE, hints: 3 }).success,
		).toBe(false);
		expect(
			answerPayloadSchema.safeParse({ ...OLD_SHAPE, wrongTry: false }).success,
		).toBe(false);
	});
});
