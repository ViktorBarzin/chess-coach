import { describe, expect, test } from "bun:test";
import {
	caseAnswers,
	type GoldenFile,
} from "../../scripts/make-scheduler-golden";
import { isDue, replay, SCHEDULER_VERSION } from "./scheduler";
import golden from "./scheduler.golden.json";
import type { AnswerFact, Grade } from "./training-types";

const file = golden as GoldenFile;

function answer(id: string, madeAt: string, grade: Grade): AnswerFact {
	return { id, drillId: "m:g1:20", madeAt, grade, ms: 5000 };
}

describe("scheduler", () => {
	test("schedule.same-result: the golden file was made by this SCHEDULER_VERSION", () => {
		expect(file.version).toBe(SCHEDULER_VERSION);
		expect(file.cases).toHaveLength(500);
	});

	test("schedule.same-result: every golden Answer sequence gives its stored due date", () => {
		const wrong = file.cases.filter(
			(c) => replay(caseAnswers(c)).due.toISOString() !== c.due,
		);
		expect(wrong).toEqual([]);
	});

	test("schedule.same-result: the order Answers arrive in does not matter, ties break by id", () => {
		const answers = [
			answer("b", "2026-12-01T10:00:00.000Z", "good"),
			answer("a", "2026-12-01T10:00:00.000Z", "again"),
			answer("c", "2026-12-03T10:00:00.000Z", "hard"),
		];
		const due = replay(answers).due.toISOString();
		expect(replay([...answers].reverse()).due.toISOString()).toBe(due);
		expect(
			replay([
				answers[2],
				answers[0],
				answers[1],
			] as AnswerFact[]).due.toISOString(),
		).toBe(due);
	});

	test("schedule.fsrs: a first good Answer schedules a short-term step, a later good one days ahead", () => {
		const first = answer("a", "2026-12-01T10:00:00.000Z", "good");
		expect(replay([first]).due.toISOString()).toBe("2026-12-01T10:10:00.000Z");
		const second = answer("b", "2026-12-01T10:10:00.000Z", "good");
		expect(replay([first, second]).due.getTime()).toBeGreaterThan(
			Date.parse("2026-12-02T10:10:00.000Z"),
		);
	});

	test("002 US1.6 schedule.grades: again gives an earlier date than hard, and hard than good, for the same history", () => {
		const history = [
			answer("a", "2026-11-01T10:00:00.000Z", "good"),
			answer("b", "2026-11-03T10:00:00.000Z", "good"),
		];
		const after = (grade: Grade) =>
			replay([
				...history,
				answer("c", "2026-11-20T10:00:00.000Z", grade),
			]).due.getTime();
		expect(after("again")).toBeLessThan(after("hard"));
		expect(after("hard")).toBeLessThan(after("good"));
	});

	test("session.contents: a Drill with no Answers is new, not due", () => {
		expect(isDue([], new Date("2030-01-01T00:00:00Z"))).toBe(false);
		expect(() => replay([])).toThrow();
	});

	test("session.contents: isDue is true from the due instant on", () => {
		const answers = [answer("a", "2026-12-01T10:00:00.000Z", "again")];
		const due = replay(answers).due;
		expect(isDue(answers, new Date(due.getTime() - 1))).toBe(false);
		expect(isDue(answers, due)).toBe(true);
	});
});
