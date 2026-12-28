/**
 * Position keys (`repertoire.transpositions`): positions are named by the
 * position itself, so move orders that reach the same position share one
 * node. Client-safe.
 */
import type { PositionKey } from "./repertoire-types";

/** The start position's key. */
export const START_KEY: PositionKey =
	"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -";

/** The first four FEN fields; the en passant square only when a capture there is legal. */
export function positionKey(_fen: string): PositionKey {
	throw new Error("003: not built yet");
}

/** The key after `uci` is played at `key`, or null when the move is illegal. */
export function childKey(_key: PositionKey, _uci: string): PositionKey | null {
	throw new Error("003: not built yet");
}

/** Every legal move at `key`, in UCI, sorted. */
export function legalMoves(_key: PositionKey): string[] {
	throw new Error("003: not built yet");
}

/** The full move number of a 0-based ply: plies 0 and 1 are move 1. */
export function fullMoveOfPly(_ply: number): number {
	throw new Error("003: not built yet");
}
