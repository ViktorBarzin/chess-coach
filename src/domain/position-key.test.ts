import { describe, expect, test } from "bun:test";
import {
	childKey,
	fullMoveOfPly,
	legalMoves,
	lineKeys,
	positionKey,
	START_KEY,
} from "./position-key";

describe("positionKey", () => {
	test("003 repertoire.transpositions: the key is the first four FEN fields", () => {
		expect(
			positionKey("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"),
		).toBe(START_KEY);
		expect(positionKey(START_KEY)).toBe(START_KEY);
	});

	test("003 repertoire.transpositions: an en passant square with no legal capture is dropped", () => {
		// lichess and other sources write e3 after 1.e4; chess.js 1.4.0 drops it on load.
		expect(
			positionKey(
				"rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1",
			),
		).toBe("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -");
		expect(childKey(START_KEY, "e2e4")).toBe(
			"rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -",
		);
	});

	test("003 repertoire.transpositions: an en passant square with a legal capture is kept", () => {
		let key = START_KEY;
		for (const uci of ["e2e4", "a7a6", "e4e5", "d7d5"]) {
			key = childKey(key, uci) as string;
		}
		expect(key).toBe(
			"rnbqkbnr/1pp1pppp/p7/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6",
		);
		expect(legalMoves(key)).toContain("e5d6");
	});

	test("003 repertoire.transpositions: an en passant capture that leaves the king in check does not count", () => {
		// The b5 pawn may not take on c6: both pawns leave rank 5 and the rook checks the king.
		const before = "7k/2p5/8/KP5r/8/8/8/8 b - -";
		expect(childKey(before, "c7c5")).toBe("7k/8/8/KPp4r/8/8/8/8 w - -");
		expect(positionKey("7k/8/8/KPp4r/8/8/8/8 w - c6 0 2")).toBe(
			"7k/8/8/KPp4r/8/8/8/8 w - -",
		);
	});
});

describe("childKey", () => {
	test("003 repertoire.transpositions: two move orders reach one key", () => {
		const a = ["g1f3", "g8f6", "d2d4"].reduce<string | null>(
			(k, m) => (k === null ? null : childKey(k, m)),
			START_KEY,
		);
		const b = ["d2d4", "g8f6", "g1f3"].reduce<string | null>(
			(k, m) => (k === null ? null : childKey(k, m)),
			START_KEY,
		);
		expect(a).not.toBeNull();
		expect(a).toBe(b);
	});

	test("an illegal or malformed move gives null", () => {
		expect(childKey(START_KEY, "e2e5")).toBeNull();
		expect(childKey(START_KEY, "e7e5")).toBeNull();
		expect(childKey(START_KEY, "e4")).toBeNull();
		expect(childKey(START_KEY, "")).toBeNull();
	});

	test("castling and promotion in UCI", () => {
		expect(childKey("4k3/8/8/8/8/8/8/4K2R w K -", "e1g1")).toBe(
			"4k3/8/8/8/8/8/8/5RK1 b - -",
		);
		expect(childKey("4k3/P7/8/8/8/8/8/4K3 w - -", "a7a8q")).toBe(
			"Q3k3/8/8/8/8/8/8/4K3 b - -",
		);
	});
});

describe("lineKeys", () => {
	test("003 repertoire.transpositions: the key of each position of a line, up to a ply", () => {
		const line = ["e2e4", "e7e5", "g1f3", "b8c6"];
		const keys = lineKeys(line, 3);
		expect(keys).toHaveLength(4);
		expect(keys[0]).toBe(START_KEY);
		expect(keys[3]).toBe(
			childKey(
				childKey(childKey(START_KEY, "e2e4") as string, "e7e5") as string,
				"g1f3",
			) as string,
		);
		expect(lineKeys(line, 99)).toHaveLength(5);
		// An illegal move ends the line.
		expect(lineKeys(["e2e4", "e2e4"], 10)).toHaveLength(2);
	});
});

describe("legalMoves", () => {
	test("every legal move in UCI, sorted", () => {
		const moves = legalMoves(START_KEY);
		expect(moves).toHaveLength(20);
		expect(moves).toEqual([...moves].sort());
		expect(moves).toContain("g1f3");
		expect(legalMoves("4k3/P7/8/8/8/8/8/4K3 w - -")).toContain("a7a8n");
	});
});

describe("fullMoveOfPly", () => {
	test("003 repertoire.depth: plies 0 and 1 are move 1, ply 23 is move 12", () => {
		expect(fullMoveOfPly(0)).toBe(1);
		expect(fullMoveOfPly(1)).toBe(1);
		expect(fullMoveOfPly(2)).toBe(2);
		expect(fullMoveOfPly(22)).toBe(12);
		expect(fullMoveOfPly(23)).toBe(12);
		expect(fullMoveOfPly(24)).toBe(13);
	});
});
