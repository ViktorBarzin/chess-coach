import { describe, expect, test } from "bun:test";

import { formatEta, formatPoints, formatSeconds, uciToSan } from "./format";

describe("format", () => {
	test("an ETA reads in minutes or hours, rounded up", () => {
		expect(formatEta(null)).toBe(null);
		expect(formatEta(0)).toBe("less than a minute");
		expect(formatEta(30)).toBe("less than a minute");
		expect(formatEta(61)).toBe("about 2 minutes");
		expect(formatEta(3600)).toBe("about 1 hour");
		expect(formatEta(5400)).toBe("about 1 h 30 min");
	});

	test("win-chance points have one decimal", () => {
		expect(formatPoints(12.345)).toBe("12.3");
		expect(formatPoints(0)).toBe("0.0");
	});

	test("clock times from centiseconds", () => {
		expect(formatSeconds(null)).toBe(null);
		expect(formatSeconds(450)).toBe("4.5 s");
		expect(formatSeconds(12_345)).toBe("2:03");
	});

	test("a UCI move reads as SAN in its position, and a line in order", () => {
		const start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
		expect(uciToSan(start, ["e2e4"])).toEqual(["e4"]);
		expect(uciToSan(start, ["e2e4", "e7e5", "g1f3"])).toEqual([
			"e4",
			"e5",
			"Nf3",
		]);
	});

	test("an illegal move ends the line where it fails instead of throwing", () => {
		const start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
		expect(uciToSan(start, ["e2e4", "e2e4"])).toEqual(["e4"]);
	});
});
