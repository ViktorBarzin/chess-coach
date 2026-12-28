import { describe, expect, test } from "bun:test";
import { focusRuleFor, playoutVerdict } from "./focus-rule";
import type { DrillKind } from "./training-types";
import { CANDIDATES } from "./types";

describe("playoutVerdict", () => {
	test("002 US2.4 focus-rule.missed-wins-playout: 90% reached within 15 moves Solves", () => {
		expect(playoutVerdict([70, 80, 90])).toBe("solved");
		const fifteenth = [...Array<number>(14).fill(80), 92];
		expect(playoutVerdict(fifteenth)).toBe("solved");
	});

	test("002 US2.4 focus-rule.missed-wins-playout: 15 moves without 90% fails", () => {
		expect(playoutVerdict(Array<number>(15).fill(89.9))).toBe("failed");
		// A 90% on move 16 comes too late.
		expect(playoutVerdict([...Array<number>(15).fill(85), 95])).toBe("failed");
	});

	test("002 US2.4 focus-rule.missed-wins-playout: under 15 moves and under 90% continues", () => {
		expect(playoutVerdict([])).toBe("continue");
		expect(playoutVerdict(Array<number>(14).fill(89))).toBe("continue");
	});
});

describe("focusRuleFor", () => {
	test("focus-rule.rushed-wait, focus-rule.time-trouble-clock, focus-rule.missed-wins-playout: each Focus and its rule", () => {
		const kinds: DrillKind[] = ["mistake", "puzzle"];
		for (const kind of kinds) {
			expect(focusRuleFor(kind, "rushed")).toBe("rushed_wait");
			expect(focusRuleFor(kind, "time_trouble")).toBe("clock");
			expect(focusRuleFor(kind, "missed_wins")).toBe("playout");
			expect(focusRuleFor(kind, "opening")).toBe("none");
			expect(focusRuleFor(kind, "middlegame")).toBe("none");
			expect(focusRuleFor(kind, "endgame")).toBe("none");
			expect(focusRuleFor(kind, null)).toBe("none");
		}
		expect(CANDIDATES).toHaveLength(6);
	});
});
