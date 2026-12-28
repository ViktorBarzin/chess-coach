import { Chess } from "chess.js";
import type { Phase } from "./types";

/** The last full move number that is always opening. */
const OPENING_LAST_MOVE = 12;
/** A position with this many or fewer pieces other than kings and pawns is an endgame. */
const ENDGAME_PIECES = 6;

/** The FEN of every position of a Game given as UCI moves: n moves give n + 1 FENs. */
export function fens(moves: string[]): string[] {
	const chess = new Chess();
	const out = [chess.fen()];
	for (const uci of moves) {
		chess.move({
			from: uci.slice(0, 2),
			to: uci.slice(2, 4),
			promotion: uci.length > 4 ? uci.slice(4) : undefined,
		});
		out.push(chess.fen());
	}
	return out;
}

/** The FEN before move `ply` (0-based) of a Game given as UCI moves. */
export function fenAt(moves: string[], ply: number): string {
	const all = fens(moves.slice(0, ply));
	return all[all.length - 1] as string;
}

/**
 * The game phase of each move (index = ply), judged on the position before
 * the move:
 * - opening while the full move number is 12 or less, whatever the material;
 * - otherwise endgame once any position so far, including one inside moves
 *   1 to 12, had 6 or fewer pieces other than kings and pawns (sticky: a
 *   later promotion does not bring the middlegame back);
 * - otherwise middlegame.
 */
export function phases(moves: string[]): Phase[] {
	const all = fens(moves);
	let endgame = false;
	return moves.map((_, ply) => {
		endgame ||= pieceCount(all[ply] as string) <= ENDGAME_PIECES;
		if (Math.floor(ply / 2) + 1 <= OPENING_LAST_MOVE) return "opening";
		return endgame ? "endgame" : "middlegame";
	});
}

/** Pieces on the board other than kings and pawns. */
function pieceCount(fen: string): number {
	const board = fen.split(" ")[0] ?? "";
	return board.replace(/[^nbrqNBRQ]/g, "").length;
}
