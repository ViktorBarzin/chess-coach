import { describe, expect, test } from "bun:test";
import { clockSpan, parseTimeControl } from "./clock";

describe("parseTimeControl", () => {
	test("clock.time-control: base and increment in centiseconds", () => {
		expect(parseTimeControl("180+2")).toEqual({ baseCs: 18_000, incCs: 200 });
		expect(parseTimeControl("600")).toEqual({ baseCs: 60_000, incCs: 0 });
	});

	test("clock.time-control: daily and unknown controls have no clock", () => {
		expect(parseTimeControl("1/86400")).toBeNull();
		expect(parseTimeControl("-")).toBeNull();
		expect(parseTimeControl("")).toBeNull();
	});
});

describe("clockSpan", () => {
	// White 180+2: 181.5 s after move 1, 179.0 after move 2.
	// Black: 180.9 after move 1, 150.1 after move 2.
	const clocks = [18_150, 18_090, 17_900, 15_010];

	test("clock.span: a side's first move starts from the base clock", () => {
		expect(clockSpan(clocks, "180+2", 0)).toEqual({
			leftBeforeCs: 18_000,
			spentCs: 50,
		});
		expect(clockSpan(clocks, "180+2", 1)).toEqual({
			leftBeforeCs: 18_000,
			spentCs: 110,
		});
	});

	test("clock.span: later moves start from the same side's previous clock, plus increment", () => {
		expect(clockSpan(clocks, "180+2", 2)).toEqual({
			leftBeforeCs: 18_150,
			spentCs: 450,
		});
		expect(clockSpan(clocks, "180+2", 3)).toEqual({
			leftBeforeCs: 18_090,
			spentCs: 3_280,
		});
	});

	test("clock.span: time spent is never below 0", () => {
		// The clock rose by more than the increment (e.g. a time bonus).
		expect(clockSpan([18_000, 18_000, 18_500], "180+2", 2)).toEqual({
			leftBeforeCs: 18_000,
			spentCs: 0,
		});
	});

	test("clock.span: no span without a clock or a reading", () => {
		expect(clockSpan(clocks, "1/86400", 2)).toBeNull();
		expect(clockSpan(clocks, "180+2", 4)).toBeNull();
	});
});
