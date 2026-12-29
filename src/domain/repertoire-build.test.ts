import { describe, expect, test } from "bun:test";
import {
	buildInput,
	evalsByGame,
	explorerAnswer,
	fixturePlayer,
	gameLine,
	games,
	keyAfter,
} from "./__fixtures__/repertoire";
import { childKey, lineKeys, START_KEY } from "./position-key";
import { bandFor, buildBase, explorerRatings } from "./repertoire-build";
import type { BaseTree, BuildInput, GameLine } from "./repertoire-types";

const ITALIAN =
	"e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d3 d7d6 e1g1 e8g8".split(" ");
/** 28 plies: the Italian, then 16 more legal moves, so the Games run past move 12. */
const LONG = [
	...ITALIAN,
	..."c1g5 h7h6 g5h4 g7g5 h4g3 c8g4 b1d2 a7a6 a2a4 a6a5 h2h3 g4h5 d1e2 d8d7 f1e1 a8e8".split(
		" ",
	),
];

/** Making the 300-Game fixture Player and building from it takes seconds on a loaded machine. */
const FIXTURE_PLAYER_MS = 60_000;

function build(over: Partial<BuildInput>) {
	return buildBase(buildInput(over));
}

function withEvals(lines: GameLine[], over: Partial<BuildInput> = {}) {
	return build({ games: lines, evals: evalsByGame(lines), ...over });
}

function node(tree: BaseTree, uci: string[]) {
	return tree.nodes[keyAfter(uci)];
}

describe("buildBase", () => {
	test(
		"003 US1.1 repertoire.per-colour: one tree for White and one for Black, each from its own Games",
		() => {
			const { games: all, evals } = fixturePlayer();
			const white = build({ colour: "white", games: all, evals }).tree;
			const black = build({ colour: "black", games: all, evals }).tree;
			expect(white.colour).toBe("white");
			expect(black.colour).toBe("black");
			// White moves first in the White tree; Black's tree starts with the opponent's replies.
			expect(white.nodes[START_KEY]?.move?.uci).toBe("e2e4");
			expect(white.nodes[START_KEY]?.reached).toBe(150);
			expect(black.nodes[START_KEY]?.move).toBeUndefined();
			expect(black.nodes[START_KEY]?.replies?.map((r) => r.uci)).toContain(
				"d2d4",
			);
			// Black's Games do not change the White tree.
			const whiteOnly = build({
				colour: "white",
				games: all.filter((g) => g.colour === "white"),
				evals,
			}).tree;
			expect(white).toEqual(whiteOnly);
		},
		FIXTURE_PLAYER_MS,
	);

	test("003 US1.2 repertoire.most-played: the move played in the most Games", () => {
		const lines = [
			...games("e4", 3, "white", ["e2e4", "e7e5"]),
			...games("d4", 2, "white", ["d2d4", "d7d5"]),
		];
		const tree = withEvals(lines).tree;
		expect(tree.nodes[START_KEY]?.move).toEqual({
			uci: "e2e4",
			source: "most_played",
		});
	});

	test("003 US1.2 repertoire.most-played: a tie goes to the higher win chance, then UCI order", () => {
		const e4 = games("e4", 2, "white", ["e2e4", "e7e5"]);
		const d4 = games("d4", 2, "white", ["d2d4", "d7d5"]);
		const evals = {
			...evalsByGame(e4, { 1: { cp: 60 } }),
			...evalsByGame(d4, { 1: { cp: 20 } }),
		};
		const higher = build({ games: [...e4, ...d4], evals }).tree;
		expect(higher.nodes[START_KEY]?.move?.uci).toBe("e2e4");

		const even = withEvals([...e4, ...d4]).tree;
		expect(even.nodes[START_KEY]?.move?.uci).toBe("d2d4");
	});

	test("003 US1.3 repertoire.corrected: a most played move that lost 10 or more points becomes the engine's best, marked as a correction", () => {
		const lines = games("g", 3, "white", ["e2e4", "e7e5", "g1f3"]);
		// Before 1.e4 the engine says +50 with d4 best; after it, -100: about 13.7 points lost.
		const evals = evalsByGame(lines, {
			0: { cp: 50, best: "d2d4" },
			1: { cp: -100 },
		});
		const tree = build({ games: lines, evals }).tree;
		expect(tree.nodes[START_KEY]?.move).toEqual({
			uci: "d2d4",
			source: "correction",
		});
		// The tree goes on from the corrected move, which no Game reached.
		expect(node(tree, ["d2d4"])?.reached).toBe(0);
		expect(node(tree, ["e2e4"])).toBeUndefined();

		// About 7.4 points lost: the Player's own move stays.
		const small = evalsByGame(lines, {
			0: { cp: 50, best: "d2d4" },
			1: { cp: -30 },
		});
		expect(
			build({ games: lines, evals: small }).tree.nodes[START_KEY]?.move,
		).toEqual({ uci: "e2e4", source: "most_played" });
	});

	test("003 US1.3 repertoire.corrected: Black's losses are measured from Black's side", () => {
		const lines = games("b", 2, "black", ["e2e4", "f7f6", "d2d4"]);
		// Before 1...f6 White is +20; after it White is +200: Black lost about 16 points.
		const evals = evalsByGame(lines, {
			1: { cp: 20, best: "e7e5" },
			2: { cp: 200 },
		});
		const tree = build({ colour: "black", games: lines, evals }).tree;
		expect(node(tree, ["e2e4"])?.move).toEqual({
			uci: "e7e5",
			source: "correction",
		});
	});

	test("003 US1.4 repertoire.depth: a line ends at move 12", () => {
		const lines = games("long", 3, "white", LONG);
		const white = withEvals(lines).tree;
		const plies = Object.values(white.nodes).map((n) => n.ply);
		expect(Math.max(...plies)).toBe(23);
		// White's 12th move is ply 22; Black's reply after it ends the line.
		expect(node(white, LONG.slice(0, 22))?.move?.uci).toBe(LONG[22]);
		expect(node(white, LONG.slice(0, 23))?.replies).toBeUndefined();
		expect(node(white, LONG.slice(0, 24))).toBeUndefined();

		const blackLines = games("long", 3, "black", LONG);
		const black = withEvals(blackLines, { colour: "black" }).tree;
		// Black's 12th move is ply 23; the position after it is the last.
		expect(node(black, LONG.slice(0, 23))?.move?.uci).toBe(LONG[23]);
		expect(node(black, LONG.slice(0, 24))?.replies).toBeUndefined();
		expect(Math.max(...Object.values(black.nodes).map((n) => n.ply))).toBe(24);
	});

	test("003 US1.4 repertoire.depth: a line ends at a position the Games reached fewer than 2 times", () => {
		const lines = [
			gameLine("a", "white", ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4"]),
			gameLine("b", "white", ["e2e4", "e7e5", "g1f3", "g8f6", "f3e5"]),
		];
		const tree = withEvals(lines).tree;
		expect(node(tree, ["e2e4", "e7e5"])?.move?.uci).toBe("g1f3");
		const split = node(tree, ["e2e4", "e7e5", "g1f3"]);
		expect(split?.reached).toBe(2);
		expect(split?.replies).toBeUndefined();
		expect(node(tree, ["e2e4", "e7e5", "g1f3", "b8c6"])).toBeUndefined();
		expect(Object.keys(tree.nodes)).toHaveLength(4);
	});

	const US15_LINES = [
		...games("it", 3, "white", ["e2e4", "e7e5", "g1f3", "b8c6"]),
		gameLine("fr", "white", ["e2e4", "e7e6", "d2d4", "d7d5"]),
	];
	const AFTER_E4 = keyAfter(["e2e4"]);
	const AFTER_E4_E5_NF3 = keyAfter(["e2e4", "e7e5", "g1f3"]);
	const AFTER_C5 = keyAfter(["e2e4", "c7c5"]);
	const AFTER_C5_NF3 = keyAfter(["e2e4", "c7c5", "g1f3"]);
	const US15_EXPLORER = {
		[AFTER_E4]: explorerAnswer({
			e7e5: 4000,
			c7c5: 3000,
			e7e6: 600,
			c7c6: 500,
			a7a6: 490,
			d7d5: 1410,
		}),
		[AFTER_E4_E5_NF3]: explorerAnswer({ b8c6: 900, g8f6: 100 }),
		[AFTER_C5_NF3]: explorerAnswer({ d7d6: 500, b8c6: 500 }),
	};
	const US15_EVALS = {
		[AFTER_C5]: { cp: 30, mate: null, best: "g1f3" },
		[keyAfter(["e2e4", "c7c6"])]: { cp: 30, mate: null, best: "d2d4" },
		[keyAfter(["e2e4", "d7d5"])]: { cp: 30, mate: null, best: "e4d5" },
		[keyAfter(["e2e4", "e7e5", "g1f3", "g8f6"])]: {
			cp: 30,
			mate: null,
			best: "f3e5",
		},
		[keyAfter(["e2e4", "e7e6"])]: { cp: 30, mate: null, best: "b1c3" },
	};

	test("003 US1.5 repertoire.opponent-replies: explorer replies with a 5% share that the Games never met are added, with the engine's best answer, and the branch ends", () => {
		const { tree, needs } = withEvals(US15_LINES, {
			explorer: US15_EXPLORER,
			repertoireEvals: US15_EVALS,
			explorerAvailable: true,
		});
		expect(tree.explorer).toBe("used");
		const replies = tree.nodes[AFTER_E4]?.replies ?? [];
		expect(replies).toEqual([
			{ uci: "e7e5", source: "games" },
			{ uci: "c7c5", source: "explorer", share: 0.3 },
			{ uci: "d7d5", source: "explorer", share: 0.141 },
			{ uci: "e7e6", source: "explorer", share: 0.06 },
			{ uci: "c7c6", source: "explorer", share: 0.05 },
		]);
		// 4.9% is under the 5% line.
		expect(replies.some((r) => r.uci === "a7a6")).toBe(false);
		expect(tree.nodes[AFTER_C5]?.move).toEqual({
			uci: "g1f3",
			source: "reply_answer",
		});
		// The branch ends after the answer, though the explorer knows that position.
		expect(tree.nodes[AFTER_C5_NF3]?.replies).toBeUndefined();
		expect(needs).toEqual([]);
	});

	test("003 US1.5 repertoire.reply-answer: the Player's own move answers an added reply when a Game gives one", () => {
		const tree = withEvals(US15_LINES, {
			explorer: US15_EXPLORER,
			repertoireEvals: US15_EVALS,
			explorerAvailable: true,
		}).tree;
		// One Game met 1...e6 and answered 2.d4: that wins over the engine's b1c3.
		expect(tree.nodes[AFTER_E4]?.replies).toContainEqual({
			uci: "e7e6",
			source: "explorer",
			share: 0.06,
		});
		expect(node(tree, ["e2e4", "e7e6"])?.move).toEqual({
			uci: "d2d4",
			source: "most_played",
		});
		expect(node(tree, ["e2e4", "e7e6"])?.reached).toBe(1);
		expect(node(tree, ["e2e4", "e7e6", "d2d4"])?.replies).toBeUndefined();
	});

	test("003 US1.5 repertoire.opponent-replies: at Black's first move the explorer adds White's common first moves", () => {
		const lines = games("b", 2, "black", ["e2e4", "c7c5"]);
		const { tree } = withEvals(lines, {
			colour: "black",
			explorerAvailable: true,
			explorer: {
				[START_KEY]: explorerAnswer({ e2e4: 50, d2d4: 40, g1f3: 10 }),
			},
			repertoireEvals: {
				[keyAfter(["d2d4"])]: { cp: 20, mate: null, best: "d7d5" },
				[keyAfter(["g1f3"])]: { cp: 20, mate: null, best: "g8f6" },
			},
		});
		expect(tree.nodes[START_KEY]?.replies?.map((r) => r.uci)).toEqual([
			"e2e4",
			"d2d4",
			"g1f3",
		]);
		expect(node(tree, ["d2d4"])?.move?.uci).toBe("d7d5");
		expect(node(tree, ["e2e4"])?.move).toEqual({
			uci: "c7c5",
			source: "most_played",
		});
	});

	test("003 repertoire.position-stats: each position holds how many Games reached it and their results from there", () => {
		const lines = [
			gameLine("w", "white", ["e2e4", "e7e5", "g1f3"], "win"),
			gameLine("d", "white", ["e2e4", "e7e5", "g1f3"], "draw"),
			gameLine("l", "white", ["e2e4", "c7c5", "g1f3"], "loss"),
		];
		const tree = withEvals(lines).tree;
		expect(tree.nodes[START_KEY]).toMatchObject({
			reached: 3,
			results: { w: 1, d: 1, l: 1 },
			ply: 0,
		});
		expect(node(tree, ["e2e4", "e7e5"])).toMatchObject({
			reached: 2,
			results: { w: 1, d: 1, l: 0 },
			ply: 2,
		});
	});

	test("003 repertoire.transpositions: two move orders share one node, its move and its counts", () => {
		const lines = [
			...games("a", 2, "black", ["d2d4", "g8f6", "g1f3", "e7e6", "c2c4"]),
			...games("b", 2, "black", ["g1f3", "g8f6", "d2d4", "e7e6", "c2c4"]),
		];
		const tree = withEvals(lines, { colour: "black" }).tree;
		const viaD4 = childKey(keyAfter(["d2d4", "g8f6"]), "g1f3");
		const viaNf3 = childKey(keyAfter(["g1f3", "g8f6"]), "d2d4");
		expect(viaD4).toBe(viaNf3);
		const shared = tree.nodes[viaD4 as string];
		expect(shared?.reached).toBe(4);
		expect(shared?.move).toEqual({ uci: "e7e6", source: "most_played" });
		expect(node(tree, ["d2d4", "g8f6"])?.replies).toEqual([
			{ uci: "g1f3", source: "games" },
		]);
		expect(node(tree, ["g1f3", "g8f6"])?.replies).toEqual([
			{ uci: "d2d4", source: "games" },
		]);
		const withMove = Object.values(tree.nodes).filter((n) => n.move);
		expect(withMove.map((n) => n.move?.uci).sort()).toEqual([
			"e7e6",
			"g8f6",
			"g8f6",
		]);
	});

	test("003 repertoire.most-played: a colour with fewer than 2 Games has an empty tree", () => {
		const one = withEvals([gameLine("x", "white", ["e2e4", "e7e5"])]).tree;
		expect(one.nodes).toEqual({
			[START_KEY]: { reached: 1, results: { w: 1, d: 0, l: 0 }, ply: 0 },
		});
		const none = build({ colour: "black" }).tree;
		expect(none.nodes).toEqual({
			[START_KEY]: { reached: 0, results: { w: 0, d: 0, l: 0 }, ply: 0 },
		});
	});

	test("003 repertoire.opponent-replies: with the explorer unavailable the tree keeps the cached answers' replies, adds no new one and asks for nothing", () => {
		const used = withEvals(US15_LINES, {
			explorer: US15_EXPLORER,
			repertoireEvals: US15_EVALS,
			explorerAvailable: true,
		}).tree;
		const { tree, needs } = withEvals(US15_LINES, {
			explorer: US15_EXPLORER,
			repertoireEvals: US15_EVALS,
			explorerAvailable: false,
		});
		expect(tree.explorer).toBe("unavailable");
		// A refused or missing token drops no reply the cache already gave.
		expect(tree.nodes).toEqual(used.nodes);
		expect(needs).toEqual([]);

		// With nothing cached, only the Games' replies, and no ask.
		const bare = withEvals(US15_LINES, {
			repertoireEvals: US15_EVALS,
			explorerAvailable: false,
		});
		expect(bare.tree.nodes[AFTER_E4]?.replies).toEqual([
			{ uci: "e7e5", source: "games" },
		]);
		expect(
			Object.values(bare.tree.nodes).flatMap((n) => n.replies ?? []),
		).not.toContainEqual(expect.objectContaining({ source: "explorer" }));
		expect(bare.needs).toEqual([]);
	});

	test("003 repertoire.reply-answer: needs lists the explorer answers and engine evaluations the build lacked", () => {
		const first = withEvals(US15_LINES, {
			explorerAvailable: true,
			band: 1800,
		});
		expect(first.needs).toEqual(
			[AFTER_E4, AFTER_E4_E5_NF3]
				.sort()
				.map((key) => ({ kind: "explorer", key, band: 1800 })),
		);
		expect(first.tree.nodes[AFTER_E4]?.replies).toEqual([
			{ uci: "e7e5", source: "games" },
		]);

		const second = withEvals(US15_LINES, {
			explorerAvailable: true,
			band: 1800,
			explorer: US15_EXPLORER,
		});
		// The own move answers 1...e6; every other added reply needs the engine.
		expect(second.needs).toEqual(
			[
				["e2e4", "c7c5"],
				["e2e4", "c7c6"],
				["e2e4", "d7d5"],
				["e2e4", "e7e5", "g1f3", "g8f6"],
			]
				.map(keyAfter)
				.sort()
				.map((key) => ({ kind: "eval", key })),
		);
		expect(second.tree.nodes[AFTER_C5]?.move).toBeUndefined();

		const third = withEvals(US15_LINES, {
			explorerAvailable: true,
			band: 1800,
			explorer: US15_EXPLORER,
			repertoireEvals: US15_EVALS,
		});
		expect(third.needs).toEqual([]);
	});

	test("003 edit.replace-move: the position after a replaced move is expanded from the explorer, answers marked edit_extension", () => {
		const lines = games("e4", 3, "white", ["e2e4", "e7e5", "g1f3"]);
		const afterD4 = keyAfter(["d2d4"]);
		const edits = [
			{
				id: "e1",
				madeAt: "2026-12-28T10:00:00.000Z",
				payload: {
					colour: "white" as const,
					positionKey: START_KEY,
					op: "replace" as const,
					uci: "d2d4",
				},
			},
		];
		const needing = withEvals(lines, { explorerAvailable: true, edits });
		expect(needing.needs).toContainEqual({
			kind: "explorer",
			key: afterD4,
			band: 1600,
		});
		// The base keeps the built move; the edit is applied on top by applyEdits.
		expect(needing.tree.nodes[START_KEY]?.move?.uci).toBe("e2e4");

		const { tree } = withEvals(lines, {
			explorerAvailable: true,
			edits,
			explorer: { [afterD4]: explorerAnswer({ d7d5: 60, g8f6: 40 }) },
			repertoireEvals: {
				[keyAfter(["d2d4", "d7d5"])]: { cp: 30, mate: null, best: "c2c4" },
				[keyAfter(["d2d4", "g8f6"])]: { cp: 30, mate: null, best: "c2c4" },
			},
		});
		expect(tree.nodes[afterD4]?.replies?.map((r) => r.uci)).toEqual([
			"d7d5",
			"g8f6",
		]);
		expect(node(tree, ["d2d4", "d7d5"])?.move).toEqual({
			uci: "c2c4",
			source: "edit_extension",
		});

		// A later reset of the move slot drops the extension.
		const reset = withEvals(lines, {
			explorerAvailable: true,
			edits: [
				...edits,
				{
					id: "e2",
					madeAt: "2026-12-28T11:00:00.000Z",
					payload: {
						colour: "white" as const,
						positionKey: START_KEY,
						op: "reset" as const,
					},
				},
			],
		});
		expect(reset.tree.nodes[afterD4]).toBeUndefined();
	});

	test("003 edit.add-reply: an added reply's position gets the engine's best answer, marked edit_extension", () => {
		const lines = games("e4", 3, "white", ["e2e4", "e7e5", "g1f3"]);
		const afterB6 = keyAfter(["e2e4", "b7b6"]);
		const edits = [
			{
				id: "a1",
				madeAt: "2026-12-28T10:00:00.000Z",
				payload: {
					colour: "white" as const,
					positionKey: AFTER_E4,
					op: "add_reply" as const,
					uci: "b7b6",
				},
			},
		];
		const first = withEvals(lines, { edits });
		expect(first.needs).toEqual([{ kind: "eval", key: afterB6 }]);
		const { tree } = withEvals(lines, {
			edits,
			repertoireEvals: { [afterB6]: { cp: 40, mate: null, best: "d2d4" } },
		});
		expect(tree.nodes[afterB6]?.move).toEqual({
			uci: "d2d4",
			source: "edit_extension",
		});
		// Edits of the other colour are ignored.
		const other = withEvals(lines, {
			edits: edits.map((e) => ({
				...e,
				payload: { ...e.payload, colour: "black" as const },
			})),
		});
		expect(other.tree.nodes[afterB6]).toBeUndefined();
	});

	test(
		"003 repertoire.most-played: the same input gives a deep-equal tree, whatever the Game order",
		() => {
			const { games: all, evals } = fixturePlayer();
			const input = buildInput({
				colour: "black",
				games: all,
				evals,
				explorerAvailable: true,
			});
			const a = buildBase(input);
			const b = buildBase({ ...input, games: [...all].reverse() });
			expect(b).toEqual(a);
			expect(JSON.stringify(b)).toBe(JSON.stringify(a));
		},
		FIXTURE_PLAYER_MS,
	);

	test(
		"003 outcome.covers-own-games: for 300 Games the tree holds the position after the Player's 5th move in at least 60% of them",
		() => {
			const { games: all, evals } = fixturePlayer();
			expect(all).toHaveLength(300);
			const trees = {
				white: build({ colour: "white", games: all, evals }).tree,
				black: build({ colour: "black", games: all, evals }).tree,
			};
			const held = all.filter((g) => {
				const plies = g.colour === "white" ? 9 : 10;
				const key = lineKeys(g.uci, plies)[plies];
				return key !== undefined && key in trees[g.colour].nodes;
			}).length;
			expect(held / all.length).toBeGreaterThanOrEqual(0.6);
			const sizes = Object.values(trees).map(
				(t) => Object.keys(t.nodes).length,
			);
			// plan.md: about 100 to 400 positions per colour.
			for (const size of sizes) expect(size).toBeLessThanOrEqual(400);
		},
		FIXTURE_PLAYER_MS,
	);
});

describe("outcome.ready-after-backfill", () => {
	/** The explorer pace until it is measured (drizzle/0005_seed_explorer_setting.sql). */
	const START_PACE_MS = 1_000;
	/** The server reads what a tree reaches and builds again, at most this many rounds. */
	const MAX_PASSES = 8;

	test(
		"003 outcome.ready-after-backfill: for 300 Games the builds and the explorer requests at the starting pace fit in 10 minutes",
		() => {
			const { games: all, evals } = fixturePlayer();
			const started = performance.now();
			const built = (["white", "black"] as const).map(
				(colour) =>
					build({ colour, games: all, evals, explorerAvailable: true }).needs,
			);
			const buildMs = performance.now() - started;
			const asks = built.flat().filter((n) => n.kind === "explorer").length;
			expect(asks).toBeGreaterThan(0);
			// The engine's position jobs are not counted: their time is the
			// server engine's, measured in 001, not the builder's.
			expect(MAX_PASSES * buildMs + asks * START_PACE_MS).toBeLessThan(
				10 * 60_000,
			);
		},
		FIXTURE_PLAYER_MS,
	);
});

describe("bandFor", () => {
	test("003 repertoire.rating-band: the lichess group that holds the rating; below 1000 is 1000", () => {
		expect(bandFor(600)).toBe(1000);
		expect(bandFor(1000)).toBe(1000);
		expect(bandFor(1199)).toBe(1000);
		expect(bandFor(1599)).toBe(1400);
		expect(bandFor(1600)).toBe(1600);
		expect(bandFor(2499)).toBe(2200);
		expect(bandFor(2500)).toBe(2500);
		expect(bandFor(3100)).toBe(2500);
	});

	test("003 repertoire.rating-band: the explorer is asked for the band and the one above", () => {
		expect(explorerRatings(1000)).toEqual([1000, 1200]);
		expect(explorerRatings(1600)).toEqual([1600, 1800]);
		expect(explorerRatings(2200)).toEqual([2200, 2500]);
		expect(explorerRatings(2500)).toEqual([2500]);
	});
});
