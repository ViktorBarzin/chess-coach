/**
 * Judging a move (plan 002, "Solve"). Pure: the device judges with no
 * network call between the move and the verdict (`outcome.instant-verdict`).
 */
import { Chess, type Square } from "chess.js";
import {
	type Grade,
	type MoveScore,
	type PuzzleInfo,
	SOLVE_POINTS,
} from "./training-types";
import type { Colour } from "./types";
import { winChance } from "./win-chance";

/**
 * Win chances are floats: a gap of exactly 5 points can come out as
 * 5.000000000000007. Gaps this close to the line count as on it.
 */
const FLOAT_SLACK = 1e-9;

const OTHER: Record<Colour, Colour> = { white: "black", black: "white" };

/** A king move onto its own rook (`e1h1`) is castling; boards send either form. */
const KING_ONTO_ROOK: Record<string, string> = {
	e1h1: "e1g1",
	e1a1: "e1c1",
	e8h8: "e8g8",
	e8a8: "e8c8",
};

/**
 * Engine order from `colour`'s side: mates for `colour` first, the fastest
 * first, then centipawns, then mates against, the slowest first. Win chance
 * caps at +-1000 cp, so this picks the best among moves of equal win chance.
 */
function engineKey(score: MoveScore, colour: Colour): number {
	const sign = colour === "white" ? 1 : -1;
	if (score.mate !== null) {
		// mate = 0: the side to move after the move, the opponent, is mated.
		if (score.mate === 0) return 1e9;
		const forUs = Math.sign(score.mate) === sign;
		return forUs ? 1e9 - Math.abs(score.mate) : -1e9 + Math.abs(score.mate);
	}
	return sign * (score.cp ?? 0);
}

/**
 * `solve.within-5-points`, `schedule.grades`: `gap` is the best move's
 * win chance minus the played move's, for `colour`. Each score is of the
 * position after its move, so the opponent is to move there.
 */
export function judgeMistake(
	moveEvals: readonly MoveScore[],
	played: string,
	colour: Colour,
): { solved: boolean; grade: Grade; best: string; gap: number } {
	let best: MoveScore | undefined;
	for (const m of moveEvals) {
		if (best === undefined || engineKey(m, colour) > engineKey(best, colour)) {
			best = m;
		}
	}
	if (best === undefined) {
		throw new Error("judgeMistake: a Mistake Drill needs its move scores");
	}
	const uci = moveEvals.some((m) => m.uci === played)
		? played
		: (KING_ONTO_ROOK[played] ?? played);
	const move = moveEvals.find((m) => m.uci === uci);
	if (move === undefined) {
		throw new Error(`judgeMistake: no score for move ${played}`);
	}
	const win = (m: MoveScore) => winChance(m, colour, OTHER[colour]);
	const gap = win(best) - win(move);
	const solved = gap <= SOLVE_POINTS + FLOAT_SLACK;
	const grade: Grade =
		move.uci === best.uci ? "good" : solved ? "hard" : "again";
	return { solved, grade, best: best.uci, gap };
}

/** `played` with castling given as king-onto-rook turned into king-two-squares. */
function normaliseCastling(chess: Chess, played: string): string {
	const castle = KING_ONTO_ROOK[played];
	if (castle === undefined) return played;
	const piece = chess.get(played.slice(0, 2) as Square);
	return piece?.type === "k" ? castle : played;
}

/**
 * `solve.puzzle-moves`: `step` is the index in `puzzle.moves` of the
 * Player's move (odd: the opponent plays the even ones), `fen` is the
 * position the Player moved in. On the last move any mate in one also
 * solves the puzzle.
 */
export function judgePuzzleStep(
	puzzle: PuzzleInfo,
	step: number,
	played: string,
	fen: string,
): "continue" | "solved" | "failed" {
	const expected = puzzle.moves[step];
	if (expected === undefined || step % 2 !== 1) {
		throw new Error(`judgePuzzleStep: ${step} is not a Player move`);
	}
	const chess = new Chess(fen);
	const uci = normaliseCastling(chess, played);
	const last = step === puzzle.moves.length - 1;
	if (uci === expected) return last ? "solved" : "continue";
	if (last && isMateInOne(chess, uci)) return "solved";
	return "failed";
}

function isMateInOne(chess: Chess, uci: string): boolean {
	try {
		chess.move({
			from: uci.slice(0, 2),
			to: uci.slice(2, 4),
			promotion: uci.slice(4) || undefined,
		});
	} catch {
		// An illegal move is not a mate; the board offers only legal ones.
		return false;
	}
	return chess.isCheckmate();
}
