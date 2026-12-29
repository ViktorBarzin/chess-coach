import { expect, test } from "bun:test";

import { openingDrillId } from "#/domain/drill-id";
import { START_KEY } from "#/domain/position-key";
import type { EffectiveTree } from "#/domain/repertoire-types";
import { isEmpty, outline, positionInfo } from "./position";

const E4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -";
const E4E5 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -";

const TREE: EffectiveTree = {
	colour: "white",
	nodes: {
		[START_KEY]: {
			reached: 30,
			results: { w: 14, d: 6, l: 10 },
			ply: 0,
			move: { uci: "e2e4", source: "most_played" },
		},
		[E4]: {
			reached: 30,
			results: { w: 14, d: 6, l: 10 },
			ply: 1,
			replies: [
				{ uci: "e7e5", source: "games" },
				{ uci: "d7d5", source: "explorer", share: 0.12 },
			],
		},
		[E4E5]: {
			reached: 18,
			results: { w: 9, d: 3, l: 6 },
			ply: 2,
			move: { uci: "f1c4", source: "edit" },
		},
	},
};

test("003 US1.6 repertoire.position-stats: a position carries its reached count and results, and the Player's move with its Drill", () => {
	const start = positionInfo(TREE, START_KEY);
	expect(start.playerToMove).toBe(true);
	expect(start.node?.reached).toBe(30);
	expect(start.node?.results).toEqual({ w: 14, d: 6, l: 10 });
	expect(start.move).toEqual({
		uci: "e2e4",
		san: "e4",
		source: "most_played",
		child: E4,
		drillId: openingDrillId("white", START_KEY, "e2e4"),
	});
	expect(start.pending).toBe(false);
});

test("an opponent position lists its replies with their source and share", () => {
	const at = positionInfo(TREE, E4);
	expect(at.playerToMove).toBe(false);
	expect(at.replies.map((r) => [r.san, r.source, r.share])).toEqual([
		["e5", "games", undefined],
		["d5", "explorer", 0.12],
	]);
	expect(at.replies[0]?.child).toBe(E4E5);
});

test("a position the tree does not hold yet is pending: the rest of its line is being built", () => {
	const below = positionInfo(
		TREE,
		"rnbqkbnr/pppp1ppp/8/4p3/2B1P3/8/PPPP1PPP/RNBQK1NR b KQkq -",
	);
	expect(below.node).toBeNull();
	expect(below.pending).toBe(true);
});

test("the outline lists every move from the first, with move numbers", () => {
	expect(outline(TREE).map((r) => [r.label, r.by, r.depth])).toEqual([
		["1. e4", "player", 0],
		["1... e5", "opponent", 1],
		["2. Bc4", "player", 2],
		["1... d5", "opponent", 1],
	]);
});

test("a colour with nothing at the first move is empty", () => {
	expect(isEmpty(TREE)).toBe(false);
	expect(isEmpty({ colour: "black", nodes: {} })).toBe(true);
});
