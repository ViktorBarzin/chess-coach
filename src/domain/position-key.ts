/**
 * Position keys (`repertoire.transpositions`): positions are named by the
 * position itself, so move orders that reach the same position share one
 * node. Client-safe.
 */
import { Chess } from "chess.js";
import type { PositionKey } from "./repertoire-types";
import type { Colour } from "./types";

/** The start position's key. */
export const START_KEY: PositionKey =
	"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -";

/** The side to move at `key`: its second field, "b" for Black, else White. */
export function sideToMoveAt(key: PositionKey): Colour {
	return key.split(" ")[1] === "b" ? "black" : "white";
}

/** A board loaded from a key or a FEN with or without its move counters. */
function board(fenOrKey: string): Chess {
	const fields = fenOrKey.trim().split(/\s+/);
	return new Chess(
		fields.length === 4 ? `${fields.join(" ")} 0 1` : fields.join(" "),
	);
}

/** The key of a loaded board. chess.js 1.4.0 writes the en passant square only when a capture there is legal. */
function keyOf(chess: Chess): PositionKey {
	return chess.fen().split(" ").slice(0, 4).join(" ");
}

/** The first four FEN fields; the en passant square only when a capture there is legal. */
export function positionKey(fen: string): PositionKey {
	return keyOf(board(fen));
}

/** The key after `uci` is played at `key`, or null when the move is illegal. */
export function childKey(key: PositionKey, uci: string): PositionKey | null {
	if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null;
	const chess = board(key);
	try {
		chess.move({
			from: uci.slice(0, 2),
			to: uci.slice(2, 4),
			promotion: uci.length > 4 ? uci.slice(4) : undefined,
		});
	} catch {
		return null;
	}
	return keyOf(chess);
}

/**
 * The keys of a line's positions from the start, plies 0 up to `lastPly`
 * (index = ply). Stops early at the line's end or at an illegal move. One
 * board for the whole line, so indexing hundreds of Games stays fast.
 */
export function lineKeys(
	uci: readonly string[],
	lastPly: number,
): PositionKey[] {
	const chess = new Chess();
	const keys = [keyOf(chess)];
	for (let ply = 0; ply < lastPly && ply < uci.length; ply++) {
		const move = uci[ply] as string;
		try {
			chess.move({
				from: move.slice(0, 2),
				to: move.slice(2, 4),
				promotion: move.length > 4 ? move.slice(4) : undefined,
			});
		} catch {
			break;
		}
		keys.push(keyOf(chess));
	}
	return keys;
}

/** Every legal move at `key`, in UCI, sorted. */
export function legalMoves(key: PositionKey): string[] {
	return board(key)
		.moves({ verbose: true })
		.map((m) => `${m.from}${m.to}${m.promotion ?? ""}`)
		.sort();
}

/** The full move number of a 0-based ply: plies 0 and 1 are move 1. */
export function fullMoveOfPly(ply: number): number {
	return Math.floor(ply / 2) + 1;
}
