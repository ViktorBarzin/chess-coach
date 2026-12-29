import { describe, expect, test } from "bun:test";

import { openingDrillId } from "#/domain/drill-id";
import type { EffectiveTree } from "#/domain/repertoire-types";
import type { SessionItem } from "#/domain/training-types";
import { itemFor, lineDrillIds, lineKey, openingLines } from "./opening-run";
import { keyId } from "./session-state";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -";
const E4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -";
const E4E5 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -";
const E4C5 = "rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -";
const E4E5NF3 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq -";
const E4C5NF3 = "rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq -";

const node = (reached: number, ply: number) => ({
	reached,
	results: { w: reached, d: 0, l: 0 },
	ply,
});

/** White: 1.e4, then e5 2.Nf3 or c5 2.Nf3. */
const WHITE: EffectiveTree = {
	colour: "white",
	nodes: {
		[START]: { ...node(10, 0), move: { uci: "e2e4", source: "most_played" } },
		[E4]: {
			...node(10, 1),
			replies: [
				{ uci: "e7e5", source: "games" },
				{ uci: "c7c5", source: "games" },
			],
		},
		[E4E5]: { ...node(6, 2), move: { uci: "g1f3", source: "most_played" } },
		[E4C5]: { ...node(4, 2), move: { uci: "g1f3", source: "most_played" } },
		[E4E5NF3]: node(6, 3),
		[E4C5NF3]: node(4, 3),
	},
};
const BLACK: EffectiveTree = { colour: "black", nodes: {} };

const e4 = openingDrillId("white", START, "e2e4");
const nf3e5 = openingDrillId("white", E4E5, "g1f3");
const nf3c5 = openingDrillId("white", E4C5, "g1f3");

const item = (
	drillId: string,
	reason: SessionItem["reason"] = "due",
	answered = false,
): SessionItem => ({ drillId, reason, answered });

describe("openingLines", () => {
	test("003 US2.1 opening-drill.cover-due: the Session's unanswered Opening Drill items are covered by lines from move 1", () => {
		const items = [item("p:x"), item(nf3e5), item(nf3c5, "new")];
		const { lines, uncovered } = openingLines(items, [BLACK, WHITE], new Set());
		expect(uncovered).toEqual([]);
		expect(lines).toHaveLength(2);
		for (const line of lines) {
			expect(line.colour).toBe("white");
			expect(line.steps[0]?.positionKey).toBe(START);
		}
		const covered = new Set(lines.flatMap(lineDrillIds));
		expect(covered.has(nf3e5) && covered.has(nf3c5)).toBe(true);
	});

	test("answered and skipped items need no line; an item whose move left the tree is uncovered", () => {
		const gone = openingDrillId("white", E4E5, "b1c3");
		const items = [item(nf3e5, "due", true), item(nf3c5), item(gone)];
		const skipped = new Set([keyId({ drillId: nf3c5, reason: "due" })]);
		const { lines, uncovered } = openingLines(items, [WHITE], skipped);
		expect(lines).toEqual([]);
		expect(uncovered).toEqual([{ drillId: gone, reason: "due" }]);
	});
});

test("itemFor names the unanswered item of a Drill, and a `due` key for a move that is not in the plan", () => {
	const items = [item(e4, "due", true), item(e4, "retry"), item(nf3e5, "new")];
	expect(itemFor(items, e4)).toEqual({ drillId: e4, reason: "retry" });
	expect(itemFor(items, nf3c5)).toEqual({ drillId: nf3c5, reason: "due" });
});

test("lineKey is the line's first Player step that has an open item", () => {
	const items = [item(e4, "due", true), item(nf3e5, "new")];
	const line = {
		colour: "white" as const,
		steps: [
			{ positionKey: START, uci: "e2e4", by: "player" as const },
			{ positionKey: E4, uci: "e7e5", by: "opponent" as const },
			{ positionKey: E4E5, uci: "g1f3", by: "player" as const },
		],
	};
	expect(lineKey(items, line, { drillId: "x", reason: "due" })).toEqual({
		drillId: nf3e5,
		reason: "new",
	});
});
