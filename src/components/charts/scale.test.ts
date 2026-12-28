import { describe, expect, test } from "bun:test";

import { linearScale, linePath, niceTicks } from "./scale";

describe("chart scale", () => {
	test("maps the domain onto the range, both ends included", () => {
		const x = linearScale([1000, 2000], [0, 100]);
		expect(x(1000)).toBe(0);
		expect(x(1500)).toBe(50);
		expect(x(2000)).toBe(100);
	});

	test("an inverted range puts high values at the top of an SVG", () => {
		const y = linearScale([0, 10], [200, 0]);
		expect(y(10)).toBe(0);
		expect(y(0)).toBe(200);
	});

	test("a flat domain maps to the middle instead of dividing by zero", () => {
		const y = linearScale([1500, 1500], [100, 0]);
		expect(y(1500)).toBe(50);
	});

	test("ticks are round numbers that cover the domain", () => {
		expect(niceTicks(1432, 1876, 4)).toEqual([1400, 1600, 1800, 2000]);
		expect(niceTicks(0, 7.3, 4)).toEqual([0, 2, 4, 6, 8]);
	});

	test("a flat domain still gets one tick", () => {
		expect(niceTicks(1500, 1500, 4)).toEqual([1500]);
	});

	test("a line path moves to the first point and draws to the rest", () => {
		expect(
			linePath([
				[0, 10],
				[5.25, 2],
				[10, 0],
			]),
		).toBe("M0,10L5.25,2L10,0");
		expect(linePath([])).toBe("");
	});
});
