/**
 * Repertoire test data (spec 003): Game lines, their evals, explorer
 * answers and build inputs, plus a 300-Game Player who repeats a handful of
 * real openings. Everything is deterministic: the random parts use a seeded
 * generator.
 */
import { Chess, type Square } from "chess.js";
import { childKey, START_KEY } from "../position-key";
import type {
	BuildInput,
	ExplorerAnswer,
	GameLine,
	PlyEval,
	PositionKey,
} from "../repertoire-types";
import type { Colour } from "../types";

export function gameLine(
	gameId: string,
	colour: Colour,
	uci: string[],
	result: GameLine["result"] = "win",
): GameLine {
	return { gameId, colour, uci, result };
}

/** `count` Games with the same moves, ids `<prefix>-0..`. */
export function games(
	prefix: string,
	count: number,
	colour: Colour,
	uci: string[],
	result: GameLine["result"] = "win",
): GameLine[] {
	return Array.from({ length: count }, (_, i) =>
		gameLine(`${prefix}-${i}`, colour, uci, result),
	);
}

/**
 * One eval row per position of `uci` (plies 0..n): an even score with the
 * played move as best, unless `overrides` says otherwise for a ply.
 */
export function evalsFor(
	uci: readonly string[],
	overrides: Record<number, Partial<PlyEval>> = {},
): PlyEval[] {
	return Array.from({ length: uci.length + 1 }, (_, ply) => ({
		cp: 20,
		mate: null,
		best: uci[ply] ?? null,
		...overrides[ply],
	}));
}

/** Evals for every Game, by gameId, with the same overrides for each. */
export function evalsByGame(
	lines: readonly GameLine[],
	overrides: Record<number, Partial<PlyEval>> = {},
): Record<string, PlyEval[]> {
	return Object.fromEntries(
		lines.map((g) => [g.gameId, evalsFor(g.uci, overrides)]),
	);
}

/** An explorer answer from move counts; `total` defaults to their sum. */
export function explorerAnswer(
	counts: Record<string, number>,
	total?: number,
): ExplorerAnswer {
	const moves = Object.entries(counts).map(([uci, games]) => ({ uci, games }));
	return {
		total: total ?? moves.reduce((sum, m) => sum + m.games, 0),
		moves,
	};
}

/** The key after playing `uci` from the start. Throws on an illegal move. */
export function keyAfter(uci: readonly string[]): PositionKey {
	let key = START_KEY;
	for (const move of uci) {
		const next = childKey(key, move);
		if (next === null) throw new Error(`illegal ${move} after ${uci}`);
		key = next;
	}
	return key;
}

export function buildInput(over: Partial<BuildInput> = {}): BuildInput {
	return {
		colour: "white",
		games: [],
		evals: {},
		repertoireEvals: {},
		explorer: {},
		explorerAvailable: false,
		edits: [],
		band: 1600,
		builtAt: "2026-12-28T00:00:00.000Z",
		seq: 1,
		...over,
	};
}

/** mulberry32: a small seeded generator, so the fixture Player never changes. */
function seeded(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
	};
}

interface Book {
	weight: number;
	uci: string[];
}

/** The fixture Player's White openings: always 1.e4, opponents vary. */
const WHITE_BOOKS: Book[] = [
	{
		weight: 5,
		uci: "e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d3 d7d6 e1g1 e8g8".split(
			" ",
		),
	},
	{
		weight: 3,
		uci: "e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3 f8e7 e1g1 e8g8 f1e1 d7d6".split(
			" ",
		),
	},
	{
		weight: 2,
		uci: "e2e4 e7e5 g1f3 g8f6 f3e5 d7d6 e5f3 f6e4 d2d4 d6d5 f1d3 b8c6".split(
			" ",
		),
	},
	{
		weight: 4,
		uci: "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6 c1e3 e7e5".split(
			" ",
		),
	},
	{
		weight: 3,
		uci: "e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 g8f6 b1c3 e7e5 d4b5 d7d6".split(
			" ",
		),
	},
	{
		weight: 3,
		uci: "e2e4 e7e6 d2d4 d7d5 b1c3 g8f6 c1g5 f8e7 e4e5 f6d7 g5e7 d8e7".split(
			" ",
		),
	},
	{
		weight: 3,
		uci: "e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 c8f5 e4g3 f5g6 h2h4 h7h6".split(
			" ",
		),
	},
	{
		weight: 2,
		uci: "e2e4 d7d5 e4d5 d8d5 b1c3 d5a5 d2d4 g8f6 g1f3 c8f5 f1c4 e7e6".split(
			" ",
		),
	},
];

/** The fixture Player's Black openings: 1...e5 and 1...d5, with a transposition between the d4 lines. */
const BLACK_BOOKS: Book[] = [
	{
		weight: 4,
		uci: "e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d3 d7d6 e1g1 e8g8".split(
			" ",
		),
	},
	{
		weight: 3,
		uci: "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5".split(
			" ",
		),
	},
	{
		weight: 2,
		uci: "e2e4 e7e5 b1c3 g8f6 g1f3 b8c6 f1b5 f8b4 e1g1 e8g8 d2d3 d7d6".split(
			" ",
		),
	},
	{
		weight: 4,
		uci: "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7 e2e3 e8g8 g1f3 h7h6".split(
			" ",
		),
	},
	{
		weight: 3,
		uci: "d2d4 d7d5 g1f3 g8f6 c1f4 e7e6 e2e3 f8d6 f4g3 e8g8 f1d3 c7c5".split(
			" ",
		),
	},
	{
		weight: 2,
		uci: "d2d4 d7d5 c1f4 g8f6 e2e3 e7e6 g1f3 f8d6 f4g3 e8g8 f1d3 c7c5".split(
			" ",
		),
	},
	{
		weight: 2,
		uci: "c2c4 e7e5 b1c3 g8f6 g1f3 b8c6 g2g3 d7d5 c4d5 f6d5 f1g2 d5b6".split(
			" ",
		),
	},
	{
		weight: 2,
		uci: "g1f3 d7d5 g2g3 g8f6 f1g2 e7e6 e1g1 f8e7 d2d3 e8g8 b1d2 c7c5".split(
			" ",
		),
	},
];

/** Plies a fixture Game runs to: past move 12, so the tree's depth limit is what ends lines. */
const FIXTURE_PLIES = 26;

function pick<T>(rand: () => number, items: readonly T[]): T {
	return items[Math.floor(rand() * items.length)] as T;
}

function pickBook(rand: () => number, books: readonly Book[]): Book {
	const total = books.reduce((sum, b) => sum + b.weight, 0);
	let r = rand() * total;
	for (const book of books) {
		r -= book.weight;
		if (r < 0) return book;
	}
	return books[books.length - 1] as Book;
}

/**
 * A random legal move: a random piece of the side to move with a legal
 * move, then one of its moves. Asking per square keeps chess.js from
 * writing SAN for every move of the position, which is slow.
 */
function randomMove(rand: () => number, chess: Chess): string | null {
	const turn = chess.turn();
	const squares = chess
		.board()
		.flat()
		.filter((p) => p !== null && p.color === turn)
		.map((p) => p?.square as Square);
	while (squares.length > 0) {
		const [square] = squares.splice(Math.floor(rand() * squares.length), 1);
		const moves = chess.moves({ square, verbose: true });
		if (moves.length > 0) {
			const m = pick(rand, moves);
			return `${m.from}${m.to}${m.promotion ?? ""}`;
		}
	}
	return null;
}

/**
 * One fixture Game: a book line, where each side leaves the book at a
 * random ply in about 1 Game in 10, then random legal moves.
 */
function fixtureGame(
	rand: () => number,
	id: string,
	colour: Colour,
	books: readonly Book[],
): GameLine {
	const book = pickBook(rand, books);
	const playerParity = colour === "white" ? 0 : 1;
	const playerLeaves =
		rand() < 0.1 ? Math.floor(rand() * book.uci.length) : Infinity;
	const opponentLeaves =
		rand() < 0.1 ? Math.floor(rand() * book.uci.length) : Infinity;
	const uci: string[] = [];
	const chess = new Chess();
	let inBook = true;
	for (let ply = 0; ply < FIXTURE_PLIES; ply++) {
		const leaves = ply % 2 === playerParity ? playerLeaves : opponentLeaves;
		if (ply >= leaves || ply >= book.uci.length) inBook = false;
		let move = book.uci[ply] as string;
		if (!inBook) {
			const next = randomMove(rand, chess);
			if (next === null) break;
			move = next;
		}
		try {
			chess.move({
				from: move.slice(0, 2),
				to: move.slice(2, 4),
				promotion: move.length > 4 ? move.slice(4) : undefined,
			});
		} catch {
			throw new Error(`fixture: illegal ${move} in ${id}`);
		}
		uci.push(move);
	}
	const r = rand();
	const result = r < 0.5 ? "win" : r < 0.6 ? "draw" : "loss";
	return gameLine(id, colour, uci, result);
}

const players = new Map<number, ReturnType<typeof makePlayer>>();

/** The fixture Player: 300 Games, 150 per colour, with their evals. Made once per seed; treat as read-only. */
export function fixturePlayer(seed = 2026): ReturnType<typeof makePlayer> {
	let player = players.get(seed);
	if (!player) {
		player = makePlayer(seed);
		players.set(seed, player);
	}
	return player;
}

function makePlayer(seed: number): {
	games: GameLine[];
	evals: Record<string, PlyEval[]>;
} {
	const rand = seeded(seed);
	const lines: GameLine[] = [];
	for (let i = 0; i < 300; i++) {
		const colour: Colour = i % 2 === 0 ? "white" : "black";
		lines.push(
			fixtureGame(
				rand,
				`fx-${i}`,
				colour,
				colour === "white" ? WHITE_BOOKS : BLACK_BOOKS,
			),
		);
	}
	return { games: lines, evals: evalsByGame(lines) };
}
