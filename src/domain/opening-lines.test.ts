import { describe, expect, test } from "bun:test";
import { openingDrillId } from "./drill-id";
import { chooseLines, judgeLineMove, mainLine, pathTo } from "./opening-lines";
import { childKey, START_KEY, sideToMoveAt } from "./position-key";
import { applyEdits, openingDrills } from "./repertoire-edits";
import type {
	BaseNode,
	EffectiveTree,
	Line,
	PositionKey,
} from "./repertoire-types";
import type { Colour } from "./types";

function keyAfter(...moves: string[]): PositionKey {
	let key = START_KEY;
	for (const uci of moves) {
		const next = childKey(key, uci);
		if (next === null) throw new Error(`illegal ${uci} at ${key}`);
		key = next;
	}
	return key;
}

/** An effective tree from lines of moves, each played in `games` Games. */
function tree(
	colour: Colour,
	lines: { moves: string[]; games: number }[],
): EffectiveTree {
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
	return applyEdits(
		{
			colour,
			builtAt: "2026-12-28T00:00:00Z",
			seq: 1,
			explorer: "used",
			nodes,
		},
		[],
	);
}

/** The Drill of the Player's move after `moves` (the last one is the Player's). */
function drillOf(colour: Colour, moves: string[]): string {
	return openingDrillId(
		colour,
		keyAfter(...moves.slice(0, -1)),
		moves[moves.length - 1] as string,
	);
}

const ucis = (line: Line) => line.steps.map((s) => s.uci);

const RUY = ["e2e4", "e7e5", "g1f3", "b8c6", "f1b5"];
const PETROV = ["e2e4", "e7e5", "g1f3", "g8f6", "f3e5"];
const SICILIAN = ["e2e4", "c7c5", "g1f3", "d7d6", "d2d4"];
const FRENCH = ["e2e4", "e7e6", "d2d4"];
const white = () =>
	tree("white", [
		{ moves: RUY, games: 8 },
		{ moves: PETROV, games: 3 },
		{ moves: SICILIAN, games: 6 },
		{ moves: FRENCH, games: 2 },
	]);

describe("chooseLines", () => {
	test("003 US2.1 opening-drill.cover-due: the fewest lines from move 1 cover every due move, each ending at its last due move", () => {
		const due = new Set([
			drillOf("white", RUY.slice(0, 3)), // 2.Nf3, on the way to the Ruy's 3.Bb5
			drillOf("white", RUY),
			drillOf("white", FRENCH),
			drillOf("white", SICILIAN.slice(0, 3)),
		]);
		const lines = chooseLines(white(), due);
		expect(lines.map(ucis)).toEqual([RUY, SICILIAN.slice(0, 3), FRENCH]);
		for (const line of lines) {
			expect(line.colour).toBe("white");
			expect(line.steps[0]?.positionKey).toBe(START_KEY);
		}
		// Every due move is in a line.
		const covered = new Set(
			lines.flatMap((l) => l.steps.map((s) => s.drillId)),
		);
		for (const id of due) expect(covered.has(id)).toBe(true);
		expect(chooseLines(white(), new Set())).toEqual([]);
	});

	test("003 US2.1 opening-drill.cover-due: a Black line starts with the opponent's first move", () => {
		const black = tree("black", [
			{ moves: ["e2e4", "c7c5", "g1f3", "d7d6"], games: 5 },
			{ moves: ["d2d4", "g8f6", "c2c4", "e7e6"], games: 3 },
		]);
		const due = new Set([drillOf("black", ["d2d4", "g8f6", "c2c4", "e7e6"])]);
		const [line, ...rest] = chooseLines(black, due);
		expect(rest).toEqual([]);
		expect(line?.steps.map((s) => s.by)).toEqual([
			"opponent",
			"player",
			"opponent",
			"player",
		]);
		expect(line && ucis(line)).toEqual(["d2d4", "g8f6", "c2c4", "e7e6"]);
	});

	test("003 US2.6 opening-drill.cover-due: below a reply with several Player branches, only the due ones are played", () => {
		// After 1.e4 e5 2.Nf3 the opponent plays Nc6 or Nf6; only the Petrov is due.
		const lines = chooseLines(white(), new Set([drillOf("white", PETROV)]));
		expect(lines.map(ucis)).toEqual([PETROV]);
		const played = new Set(lines.flatMap((l) => l.steps.map((s) => s.uci)));
		expect(played.has("b8c6")).toBe(false);
		expect(played.has("f1b5")).toBe(false);
		expect(played.has("c7c5")).toBe(false);
	});

	test("003 US2.5 opening-drill.answers-every-move: each Player move of a line names its own Opening Drill, due or not", () => {
		const [line] = chooseLines(white(), new Set([drillOf("white", RUY)]));
		expect(line?.steps).toEqual(
			RUY.map((uci, i) => {
				const positionKey = keyAfter(...RUY.slice(0, i));
				return i % 2 === 0
					? {
							positionKey,
							uci,
							by: "player",
							drillId: openingDrillId("white", positionKey, uci),
						}
					: { positionKey, uci, by: "opponent" };
			}),
		);
		// The Drill IDs are those the tree lists, one per Player move.
		const listed = new Set(openingDrills(white()).map((d) => d.id));
		for (const s of line?.steps ?? [])
			if (s.drillId) expect(listed.has(s.drillId)).toBe(true);
	});

	test("003 repertoire.transpositions: two move orders to one position give one Opening Drill and one line through the most reached parent", () => {
		const viaD5 = ["g1f3", "d7d5", "d2d4", "g8f6", "c2c4"];
		const viaNf6 = ["g1f3", "g8f6", "d2d4", "d7d5", "c2c4"];
		const t = tree("white", [
			{ moves: viaD5, games: 5 },
			{ moves: viaNf6, games: 3 },
		]);
		const shared = keyAfter(...viaD5.slice(0, 4));
		expect(keyAfter(...viaNf6.slice(0, 4))).toBe(shared);
		const atShared = openingDrills(t).filter((d) => d.positionKey === shared);
		expect(atShared).toHaveLength(1);
		expect(atShared[0]?.reached).toBe(8);
		expect(atShared[0]?.id).toBe(openingDrillId("white", shared, "c2c4"));

		const lines = chooseLines(t, new Set([atShared[0]?.id as string]));
		expect(lines.map(ucis)).toEqual([viaD5]);
		// Swap which move order is played more: the line follows it.
		const t2 = tree("white", [
			{ moves: viaD5, games: 2 },
			{ moves: viaNf6, games: 7 },
		]);
		expect(
			chooseLines(t2, new Set([atShared[0]?.id as string])).map(ucis),
		).toEqual([viaNf6]);
	});
});

describe("judgeLineMove", () => {
	const [line] = chooseLines(white(), new Set([drillOf("white", RUY)]));

	test("003 US2.3 opening-drill.solve: a Try is right only when it is the Repertoire move, and a wrong Try names the move expected", () => {
		expect(judgeLineMove(line as Line, 4, "f1b5")).toEqual({
			right: true,
			expected: "f1b5",
		});
		expect(judgeLineMove(line as Line, 4, "f1c4")).toEqual({
			right: false,
			expected: "f1b5",
		});
		// The first Player move of the line is judged the same way.
		expect(judgeLineMove(line as Line, 0, "e2e4").right).toBe(true);
		expect(judgeLineMove(line as Line, 0, "d2d4").right).toBe(false);
	});

	test("003 opening-drill.solve: an opponent step or a step past the line is not judged", () => {
		expect(() => judgeLineMove(line as Line, 1, "e7e5")).toThrow();
		expect(() => judgeLineMove(line as Line, 9, "e7e5")).toThrow();
	});
});

describe("pathTo", () => {
	test("003 opening-info.name: the line to a position runs from the start through the most reached parent of each position", () => {
		expect(pathTo(white(), START_KEY)).toEqual([START_KEY]);
		expect(pathTo(white(), keyAfter(...RUY))).toEqual([
			START_KEY,
			...RUY.map((_, i) => keyAfter(...RUY.slice(0, i + 1))),
		]);

		// Two move orders: the path follows the one more Games came from.
		const viaD5 = ["g1f3", "d7d5", "d2d4", "g8f6"];
		const viaNf6 = ["g1f3", "g8f6", "d2d4", "d7d5"];
		const shared = keyAfter(...viaD5);
		const keysOf = (moves: string[]) => [
			START_KEY,
			...moves.map((_, i) => keyAfter(...moves.slice(0, i + 1))),
		];
		const t = tree("white", [
			{ moves: [...viaD5, "c2c4"], games: 5 },
			{ moves: [...viaNf6, "c2c4"], games: 3 },
		]);
		expect(pathTo(t, shared)).toEqual(keysOf(viaD5));
		const t2 = tree("white", [
			{ moves: [...viaD5, "c2c4"], games: 2 },
			{ moves: [...viaNf6, "c2c4"], games: 7 },
		]);
		expect(pathTo(t2, shared)).toEqual(keysOf(viaNf6));
		// It is the path the Session plays to the same move.
		const due = new Set([openingDrillId("white", shared, "c2c4")]);
		expect(chooseLines(t2, due)[0]?.steps.map((s) => s.positionKey)).toEqual(
			keysOf(viaNf6),
		);
	});

	test("003 opening-info.name: a position the tree does not reach has no path", () => {
		expect(pathTo(white(), keyAfter("d2d4"))).toBeNull();
		expect(pathTo({ colour: "white", nodes: {} }, START_KEY)).toBeNull();
	});
});

describe("mainLine", () => {
	const sans = (moves: { san: string }[]) => moves.map((m) => m.san);

	test("003 US5.4 opening-info.main-line: from a position, the Player's move and the reply the Games met most, to the end of the line", () => {
		// At 1.e4 the Games met 1...e5 11 times and 1...c5 6 times; at 2...Nc6
		// 8 times and 2...Nf6 3 times.
		const line = mainLine(white(), START_KEY);
		expect(line.map((m) => m.uci)).toEqual(RUY);
		expect(sans(line)).toEqual(["e4", "e5", "Nf3", "Nc6", "Bb5"]);
		expect(line.map((m) => m.by)).toEqual([
			"player",
			"opponent",
			"player",
			"opponent",
			"player",
		]);
		expect(line.map((m) => m.positionKey)).toEqual(
			RUY.map((_, i) => keyAfter(...RUY.slice(0, i))),
		);

		// From an opponent position the line starts with its main reply.
		const fromSicilian = mainLine(white(), keyAfter("e2e4", "c7c5"));
		expect(sans(fromSicilian)).toEqual(["Nf3", "d6", "d4"]);
		expect(fromSicilian[0]?.by).toBe("player");
		const afterNf3 = mainLine(white(), keyAfter("e2e4", "e7e5", "g1f3"));
		expect(afterNf3[0]).toMatchObject({ san: "Nc6", by: "opponent" });

		// The end of a line has no main line; nor does a position not in the tree.
		expect(mainLine(white(), keyAfter(...RUY))).toEqual([]);
		expect(mainLine(white(), keyAfter("d2d4"))).toEqual([]);
	});

	test("003 US5.4 opening-info.main-line: equal reached goes to the higher explorer share, then the lower UCI", () => {
		const e4 = keyAfter("e2e4");
		const at = (replies: { uci: string; share?: number }[]) => {
			const t = tree("white", [
				{ moves: ["e2e4", "e7e5", "g1f3"], games: 4 },
				{ moves: ["e2e4", "c7c5", "g1f3"], games: 4 },
			]);
			const node = t.nodes[e4];
			if (!node) throw new Error("no 1.e4");
			node.replies = replies.map((r) => ({ ...r, source: "explorer" }));
			return mainLine(t, e4)[0]?.uci;
		};
		expect(
			at([
				{ uci: "e7e5", share: 0.3 },
				{ uci: "c7c5", share: 0.4 },
			]),
		).toBe("c7c5");
		expect(
			at([
				{ uci: "e7e5", share: 0.4 },
				{ uci: "c7c5", share: 0.3 },
			]),
		).toBe("e7e5");
		// No share either way: the lower UCI.
		expect(at([{ uci: "e7e5" }, { uci: "c7c5" }])).toBe("c7c5");
		// A reply with more Games behind it wins over a higher share.
		const t = tree("white", [
			{ moves: ["e2e4", "e7e5", "g1f3"], games: 5 },
			{ moves: ["e2e4", "c7c5", "g1f3"], games: 4 },
		]);
		const node = t.nodes[e4];
		if (!node) throw new Error("no 1.e4");
		node.replies = [
			{ uci: "c7c5", source: "games", share: 0.6 },
			{ uci: "e7e5", source: "games", share: 0.1 },
		];
		expect(mainLine(t, e4)[0]?.uci).toBe("e7e5");
	});

	test("003 US5.4 opening-info.main-line: a line that comes back to a position it passed stops there", () => {
		const t = tree("white", [
			{ moves: ["g1f3", "g8f6", "f3g1", "f6g8"], games: 3 },
		]);
		// After 2...Ng8 the start position is back: the line stops instead of looping.
		expect(sans(mainLine(t, START_KEY))).toEqual(["Nf3", "Nf6", "Ng1", "Ng8"]);
	});
});
