import { describe, expect, test } from "bun:test";
import { openingDrillId } from "./drill-id";
import { childKey, START_KEY, sideToMoveAt } from "./position-key";
import { applyEdits, effectiveTrees, openingDrills } from "./repertoire-edits";
import type {
	BaseNode,
	BaseTree,
	PositionKey,
	RepertoireEditEntry,
	RepertoireEditPayload,
} from "./repertoire-types";
import type { Colour } from "./types";

/** The key after playing `moves` from the start. */
function keyAfter(...moves: string[]): PositionKey {
	let key = START_KEY;
	for (const uci of moves) {
		const next = childKey(key, uci);
		if (next === null) throw new Error(`illegal ${uci} at ${key}`);
		key = next;
	}
	return key;
}

/**
 * A base tree from lines of moves, each played in `games` Games: the
 * Player's moves become Repertoire moves, the opponent's moves replies.
 */
function base(
	colour: Colour,
	lines: { moves: string[]; games: number }[],
	extra: Record<PositionKey, BaseNode> = {},
): BaseTree {
	const nodes: Record<PositionKey, BaseNode> = {};
	for (const { moves, games } of lines) {
		let key = START_KEY;
		for (let ply = 0; ply <= moves.length; ply++) {
			const node = nodes[key] ?? {
				reached: 0,
				results: { w: 0, d: 0, l: 0 },
				ply,
			};
			nodes[key] = node;
			node.reached += games;
			node.results.w += games;
			const uci = moves[ply];
			if (uci === undefined) break;
			if (sideToMoveAt(key) === colour) {
				if (node.move && node.move.uci !== uci)
					throw new Error(`two moves at ${key}`);
				node.move = { uci, source: "most_played" };
			} else {
				node.replies ??= [];
				if (!node.replies.some((r) => r.uci === uci))
					node.replies.push({ uci, source: "games" });
			}
			key = keyAfter(...moves.slice(0, ply + 1));
		}
	}
	return {
		colour,
		builtAt: "2026-12-28T00:00:00Z",
		seq: 1,
		explorer: "used",
		nodes: { ...nodes, ...extra },
	};
}

let seq = 0;
function edit(
	payload: Omit<RepertoireEditPayload, "colour"> & { colour?: Colour },
	madeAt = `2026-12-28T10:00:${String(seq).padStart(2, "0")}Z`,
): RepertoireEditEntry {
	seq += 1;
	return {
		id: `e${String(seq).padStart(4, "0")}`,
		madeAt,
		payload: { colour: "white", ...payload },
	};
}

const RUY = ["e2e4", "e7e5", "g1f3", "b8c6", "f1b5"];
const SICILIAN = ["e2e4", "c7c5", "g1f3", "d7d6", "d2d4"];
const whiteBase = () =>
	base("white", [
		{ moves: RUY, games: 6 },
		{ moves: SICILIAN, games: 4 },
	]);
const drillIds = (b: ReturnType<typeof applyEdits>) =>
	openingDrills(b).map((d) => d.id);

describe("applyEdits", () => {
	test("003 opening-drill.per-move: with no edits, one Opening Drill per Player move, the most reached first", () => {
		const tree = applyEdits(whiteBase(), []);
		expect(Object.keys(tree.nodes)).toHaveLength(
			Object.keys(whiteBase().nodes).length,
		);
		expect(openingDrills(tree)).toEqual([
			{
				id: openingDrillId("white", START_KEY, "e2e4"),
				colour: "white",
				positionKey: START_KEY,
				uci: "e2e4",
				reached: 10,
			},
			...[
				[RUY, 2],
				[RUY, 4],
				[SICILIAN, 2],
				[SICILIAN, 4],
			]
				.map(([line, ply]) => {
					const moves = line as string[];
					const key = keyAfter(...moves.slice(0, ply as number));
					const uci = moves[ply as number] as string;
					return {
						id: openingDrillId("white", key, uci),
						colour: "white" as const,
						positionKey: key,
						uci,
						reached: moves === RUY ? 6 : 4,
					};
				})
				.sort((a, b) => b.reached - a.reached || (a.id < b.id ? -1 : 1)),
		]);
	});

	test("003 US3.1 edit.replace-move: the new move replaces the old one, the tree below it follows the new move, and it is a new Opening Drill", () => {
		const at = keyAfter("e2e4", "e7e5");
		const tree = applyEdits(whiteBase(), [
			edit({ positionKey: at, op: "replace", uci: "f1c4" }),
		]);
		expect(tree.nodes[at]?.move).toEqual({ uci: "f1c4", source: "edit" });
		// The old move's subtree leaves the tree; the base does not hold the
		// new one yet, so the line ends with "the rest of this line is being built".
		expect(tree.nodes[keyAfter("e2e4", "e7e5", "g1f3")]).toBeUndefined();
		expect(
			tree.nodes[keyAfter("e2e4", "e7e5", "g1f3", "b8c6")],
		).toBeUndefined();
		expect(tree.nodes[keyAfter("e2e4", "e7e5", "f1c4")]).toEqual({
			reached: 0,
			results: { w: 0, d: 0, l: 0 },
			ply: 3,
			pending: true,
		});
		// opening-drill.new-move-new-drill: the old move's Drill leaves, the new one joins.
		const ids = drillIds(tree);
		expect(ids).toContain(openingDrillId("white", at, "f1c4"));
		expect(ids).not.toContain(openingDrillId("white", at, "g1f3"));
		expect(ids).not.toContain(
			openingDrillId("white", keyAfter(...RUY.slice(0, 4)), "f1b5"),
		);
		// The Sicilian is untouched.
		expect(ids).toContain(
			openingDrillId("white", keyAfter(...SICILIAN.slice(0, 4)), "d2d4"),
		);
	});

	test("003 US3.1 edit.replace-move: once the rebuilt base holds the new move's subtree, the tree goes on below it", () => {
		const at = keyAfter("e2e4", "e7e5");
		const below = keyAfter("e2e4", "e7e5", "f1c4");
		const rebuilt = whiteBase();
		rebuilt.nodes[below] = {
			reached: 0,
			results: { w: 0, d: 0, l: 0 },
			ply: 3,
			replies: [{ uci: "g8f6", source: "explorer", share: 0.4 }],
		};
		const deeper = keyAfter("e2e4", "e7e5", "f1c4", "g8f6");
		rebuilt.nodes[deeper] = {
			reached: 0,
			results: { w: 0, d: 0, l: 0 },
			ply: 4,
			move: { uci: "d2d3", source: "edit_extension" },
		};
		const tree = applyEdits(rebuilt, [
			edit({ positionKey: at, op: "replace", uci: "f1c4" }),
		]);
		expect(tree.nodes[below]?.pending).toBeUndefined();
		expect(tree.nodes[deeper]?.move).toEqual({
			uci: "d2d3",
			source: "edit_extension",
		});
	});

	test("003 US3.1 edit.replace-move: an illegal replacement leaves the move as built", () => {
		const at = keyAfter("e2e4", "e7e5");
		const tree = applyEdits(whiteBase(), [
			edit({ positionKey: at, op: "replace", uci: "e1e3" }),
		]);
		expect(tree.nodes[at]?.move).toEqual({
			uci: "g1f3",
			source: "most_played",
		});
	});

	test("003 US3.2 edit.add-reply: an added reply joins the tree; with no answer yet its position is pending", () => {
		const at = keyAfter("e2e4");
		const tree = applyEdits(whiteBase(), [
			edit({ positionKey: at, op: "add_reply", uci: "e7e6" }),
		]);
		expect(tree.nodes[at]?.replies).toEqual([
			{ uci: "e7e5", source: "games" },
			{ uci: "c7c5", source: "games" },
			{ uci: "e7e6", source: "edit" },
		]);
		expect(tree.nodes[keyAfter("e2e4", "e7e6")]).toEqual({
			reached: 0,
			results: { w: 0, d: 0, l: 0 },
			ply: 2,
			pending: true,
		});
	});

	test("003 US3.2 edit.add-reply: the reply is answered by the base's move, which the Player can change", () => {
		const at = keyAfter("e2e4");
		const child = keyAfter("e2e4", "e7e6");
		const rebuilt = base(
			"white",
			[
				{ moves: RUY, games: 6 },
				{ moves: SICILIAN, games: 4 },
			],
			{
				[child]: {
					reached: 0,
					results: { w: 0, d: 0, l: 0 },
					ply: 2,
					move: { uci: "d2d4", source: "edit_extension" },
				},
			},
		);
		const added = edit({ positionKey: at, op: "add_reply", uci: "e7e6" });
		const tree = applyEdits(rebuilt, [added]);
		expect(tree.nodes[child]?.move).toEqual({
			uci: "d2d4",
			source: "edit_extension",
		});
		expect(tree.nodes[child]?.pending).toBeUndefined();
		expect(drillIds(tree)).toContain(openingDrillId("white", child, "d2d4"));

		const changed = applyEdits(rebuilt, [
			added,
			edit({ positionKey: child, op: "replace", uci: "d2d3" }),
		]);
		expect(changed.nodes[child]?.move).toEqual({ uci: "d2d3", source: "edit" });
	});

	test("003 US3.3 edit.remove-reply: the reply and everything below it leave the tree and its Opening Drills", () => {
		const at = keyAfter("e2e4");
		const tree = applyEdits(whiteBase(), [
			edit({ positionKey: at, op: "remove_reply", uci: "c7c5" }),
		]);
		expect(tree.nodes[at]?.replies).toEqual([{ uci: "e7e5", source: "games" }]);
		for (let ply = 2; ply <= SICILIAN.length; ply++) {
			expect(tree.nodes[keyAfter(...SICILIAN.slice(0, ply))]).toBeUndefined();
		}
		const ids = drillIds(tree);
		expect(ids).toHaveLength(3);
		expect(ids.some((id) => id.includes(keyAfter("e2e4", "c7c5")))).toBe(false);
	});

	test("003 US3.3 edit.remove-reply: a position also reached through a kept reply stays", () => {
		// 1.e4 e5 2.Nf3 Nc6 and 1.e4 Nc6 2.Nf3 e5 reach the same position.
		const b = base("white", [
			{ moves: RUY, games: 6 },
			{ moves: ["e2e4", "b8c6", "g1f3", "e7e5", "f1b5"], games: 2 },
		]);
		const tree = applyEdits(b, [
			edit({ positionKey: keyAfter("e2e4"), op: "remove_reply", uci: "b8c6" }),
		]);
		expect(tree.nodes[keyAfter("e2e4", "b8c6")]).toBeUndefined();
		expect(tree.nodes[keyAfter(...RUY.slice(0, 4))]?.move?.uci).toBe("f1b5");
	});

	test("003 US3.4 edit.sticks: applied over a rebuilt base, the edited move and the removal stay as the Player left them", () => {
		const at = keyAfter("e2e4", "e7e5");
		const edits = [
			edit({ positionKey: at, op: "replace", uci: "f1c4" }),
			edit({ positionKey: keyAfter("e2e4"), op: "remove_reply", uci: "c7c5" }),
		];
		// New Games: the Player now plays 2.Nc3, and meets the Sicilian more.
		const rebuilt = base("white", [
			{ moves: ["e2e4", "e7e5", "b1c3", "g8f6", "f2f4"], games: 9 },
			{ moves: SICILIAN, games: 12 },
		]);
		const tree = applyEdits(rebuilt, edits);
		expect(tree.nodes[at]?.move).toEqual({ uci: "f1c4", source: "edit" });
		expect(tree.nodes[keyAfter("e2e4")]?.replies).toEqual([
			{ uci: "e7e5", source: "games" },
		]);
		expect(tree.nodes[keyAfter("e2e4", "c7c5")]).toBeUndefined();
		expect(tree.nodes[keyAfter("e2e4", "e7e5", "b1c3")]).toBeUndefined();
		// The stats come from the rebuilt base.
		expect(tree.nodes[at]?.reached).toBe(9);
	});

	test("003 US3.5 edit.reset: resetting a move or a reply brings back what the Games give", () => {
		const at = keyAfter("e2e4", "e7e5");
		const edits = [
			edit({ positionKey: at, op: "replace", uci: "f1c4" }),
			edit({ positionKey: keyAfter("e2e4"), op: "remove_reply", uci: "c7c5" }),
			edit({ positionKey: at, op: "reset" }),
			edit({ positionKey: keyAfter("e2e4"), op: "reset", uci: "c7c5" }),
		];
		expect(applyEdits(whiteBase(), edits)).toEqual(applyEdits(whiteBase(), []));
		// A reply reset clears only that reply's slot, not the move slot.
		const onlyReply = applyEdits(whiteBase(), [
			edits[0] as RepertoireEditEntry,
			edit({ positionKey: at, op: "reset", uci: "f1c4" }),
		]);
		expect(onlyReply.nodes[at]?.move?.uci).toBe("f1c4");
	});

	test("004 edits.later-wins: per slot the latest edit by madeAt then id wins, whatever order they arrive in", () => {
		const at = keyAfter("e2e4", "e7e5");
		const t = "2026-12-28T12:00:00Z";
		const a = edit({ positionKey: at, op: "replace", uci: "f1c4" }, t);
		const b = edit({ positionKey: at, op: "replace", uci: "b1c3" }, t);
		const old = edit({ positionKey: at, op: "reset" }, "2026-12-27T12:00:00Z");
		for (const order of [
			[a, b, old],
			[old, b, a],
			[b, old, a],
		]) {
			expect(applyEdits(whiteBase(), order).nodes[at]?.move?.uci).toBe("b1c3");
		}
	});

	test("003 repertoire.per-colour: edits apply only to their own colour's tree", () => {
		const black = base("black", [
			{ moves: ["e2e4", "c7c5", "g1f3", "d7d6"], games: 5 },
		]);
		const at = keyAfter("e2e4");
		const trees = effectiveTrees({
			bases: [black, whiteBase()],
			edits: [
				edit({ colour: "black", positionKey: at, op: "replace", uci: "e7e5" }),
				edit({ positionKey: at, op: "remove_reply", uci: "c7c5" }),
			],
		});
		expect(trees.map((t) => t.colour)).toEqual(["white", "black"]);
		expect(trees[1]?.nodes[at]?.move).toEqual({ uci: "e7e5", source: "edit" });
		expect(trees[0]?.nodes[keyAfter("e2e4", "c7c5")]).toBeUndefined();
		expect(trees[1]?.nodes[START_KEY]?.replies).toEqual([
			{ uci: "e2e4", source: "games" },
		]);
	});
});
