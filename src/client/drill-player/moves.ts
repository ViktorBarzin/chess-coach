/**
 * Board helpers for the Drill player: legal moves, UCI, and the positions
 * of a line. Pure, on chess.js.
 */
import { Chess, type Square } from "chess.js";
import type { Colour } from "#/domain/types";

export function sideToMove(fen: string): Colour {
	return new Chess(fen).turn() === "w" ? "white" : "black";
}

export function otherColour(colour: Colour): Colour {
	return colour === "white" ? "black" : "white";
}

/** The squares the piece on `from` can move to. */
export function targets(fen: string, from: string): string[] {
	return new Chess(fen)
		.moves({ square: from as Square, verbose: true })
		.map((m) => m.to);
}

/** True when `from` holds a piece of the side to move. */
export function ownPiece(fen: string, square: string): boolean {
	const chess = new Chess(fen);
	return chess.get(square as Square)?.color === chess.turn();
}

/** True when moving `from` to `to` is a legal pawn promotion. */
export function isPromotion(fen: string, from: string, to: string): boolean {
	return new Chess(fen)
		.moves({ square: from as Square, verbose: true })
		.some((m) => m.to === to && m.promotion !== undefined);
}

/** The position after `uci`, or null when it is not legal in `fen`. */
export function play(fen: string, uci: string): string | null {
	const chess = new Chess(fen);
	try {
		chess.move({
			from: uci.slice(0, 2),
			to: uci.slice(2, 4),
			promotion: uci.length > 4 ? uci.slice(4, 5) : undefined,
		});
	} catch {
		return null;
	}
	return chess.fen();
}

/** The position before each move of `line` and after the last one. */
export function linePositions(fen: string, line: readonly string[]): string[] {
	const positions = [fen];
	let at = fen;
	for (const uci of line) {
		const next = play(at, uci);
		if (next === null) throw new Error(`${uci} is not legal in ${at}`);
		positions.push(next);
		at = next;
	}
	return positions;
}

export type GameEnd = "checkmate" | "draw" | null;

export function gameEnd(fen: string): GameEnd {
	const chess = new Chess(fen);
	if (chess.isCheckmate()) return "checkmate";
	if (chess.isGameOver()) return "draw";
	return null;
}
