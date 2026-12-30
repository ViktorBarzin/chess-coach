/**
 * Judging a move (plan 002, "Solve"). Pure: the device judges with no
 * network call between the move and the verdict (`outcome.instant-verdict`).
 */
import { Chess, type Square } from "chess.js";
import {
	type AnswerPayload,
	type Attempt,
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
 * The move a Mistake Drill judges as best: the top of `moveEvals` in engine
 * order for `colour`. The Hint points at this move too, so a hinted move is
 * always judged right and best (`solve.hint`).
 */
export function bestMoveScore(
	moveEvals: readonly MoveScore[],
	colour: Colour,
): MoveScore {
	let best: MoveScore | undefined;
	for (const m of moveEvals) {
		if (best === undefined || engineKey(m, colour) > engineKey(best, colour)) {
			best = m;
		}
	}
	if (best === undefined) {
		throw new Error("bestMoveScore: a Mistake Drill needs its move scores");
	}
	return best;
}

/**
 * `solve.within-5-points`, for one Try: `right` when the played move is
 * within 5 points of the best, `best` when it is the engine's best move.
 * `gap` is the best move's win chance minus the played move's, for
 * `colour`. Each score is of the position after its move, so the opponent
 * is to move there.
 */
export function judgeMistake(
	moveEvals: readonly MoveScore[],
	played: string,
	colour: Colour,
): { right: boolean; best: boolean; bestUci: string; gap: number } {
	const best = bestMoveScore(moveEvals, colour);
	const uci = moveEvals.some((m) => m.uci === played)
		? played
		: (KING_ONTO_ROOK[played] ?? played);
	const move = moveEvals.find((m) => m.uci === uci);
	if (move === undefined) {
		throw new Error(`judgeMistake: no score for move ${played}`);
	}
	const win = (m: MoveScore) => winChance(m, colour, OTHER[colour]);
	const gap = win(best) - win(move);
	return {
		right: gap <= SOLVE_POINTS + FLOAT_SLACK,
		best: move.uci === best.uci,
		bestUci: best.uci,
		gap,
	};
}

/**
 * `played` in `fen` with castling given as king-onto-rook (`e1h1`) turned
 * into king-two-squares (`e1g1`), the form chess.js and the stored lines use.
 */
export function canonicalMove(fen: string, played: string): string {
	return normaliseCastling(new Chess(fen), played);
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
 * position the Player moved in. One Try: "continue" when it is the
 * solution's move and more follow, "found" when it ends the solution, and
 * on the last move any mate in one is also "found".
 */
export function judgePuzzleStep(
	puzzle: PuzzleInfo,
	step: number,
	played: string,
	fen: string,
): "continue" | "found" | "wrong" {
	const expected = puzzle.moves[step];
	if (expected === undefined || step % 2 !== 1) {
		throw new Error(`judgePuzzleStep: ${step} is not a Player move`);
	}
	const chess = new Chess(fen);
	const uci = normaliseCastling(chess, played);
	const last = step === puzzle.moves.length - 1;
	if (uci === expected) return last ? "found" : "continue";
	if (last && isMateInOne(chess, uci)) return "found";
	return "wrong";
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

/** Where the move a Hint points at comes from (`solve.hint`, `opening-drill.hint`). */
export type HintSource =
	| { kind: "mistake"; best: string }
	| { kind: "puzzle"; puzzle: PuzzleInfo }
	| { kind: "line"; uci: string }
	/** A later Combination move: the step's line move, or the device engine's best off the line (`combo.hint`). */
	| { kind: "move"; uci: string };

/**
 * `solve.hint`: the move the Player must find next. For a puzzle `step` is
 * the 0-based index of the Player move to find, so the move is
 * `puzzle.moves[2 * step + 1]`; a Mistake or a line move has one move to
 * find and ignores `step`.
 */
export function hintMove(
	source: HintSource,
	step: number,
): { from: string; to: string } {
	let uci: string | undefined;
	switch (source.kind) {
		case "mistake":
			uci = source.best;
			break;
		case "line":
		case "move":
			uci = source.uci;
			break;
		case "puzzle":
			uci = source.puzzle.moves[2 * step + 1];
			break;
	}
	if (uci === undefined) {
		throw new Error(`hintMove: no Player move ${step} to find`);
	}
	return { from: uci.slice(0, 2), to: uci.slice(2, 4) };
}

/**
 * `solve.first-try`, `schedule.grades-tries`, `combo.grade`: Again when the
 * first Try was wrong, Show answer was used, the clock ran out or the
 * play-out failed; else Hard after any Hint, with a right move that is not
 * the best, or with a slip at a later Combination move; else Good. Solved
 * is every grade but Again, except that a wrong Try, Show answer or the
 * clock at a later Combination move also leaves it not Solved (a Hint keeps
 * it Solved). An Attempt without `combo` grades as before Combinations.
 */
export function gradeDrill(a: Attempt): { solved: boolean; grade: Grade } {
	const grade: Grade =
		a.wrongTry || a.shown || a.timedOut || a.playout === "failed"
			? "again"
			: a.hints > 0 ||
					!a.best ||
					(a.combo !== undefined && a.combo.slipAt !== null)
				? "hard"
				: "good";
	const slip = a.combo?.slip ?? null;
	const comboUnsolved =
		slip === "wrong" || slip === "shown" || slip === "clock";
	return { solved: grade !== "again" && !comboUnsolved, grade };
}

type AttemptFields = Pick<
	AnswerPayload,
	"wrongTry" | "hints" | "shown" | "timedOut" | "combo"
>;

/**
 * The Attempt's fields of an Answer (`answer.records`,
 * `answer.combination`), only those that are true, non-zero or set, so an
 * Answer with none of them stays byte-identical to one written before they
 * existed.
 */
export function attemptFields(a: Attempt): AttemptFields {
	const fields: AttemptFields = {};
	if (a.wrongTry) fields.wrongTry = true;
	if (a.hints !== 0) fields.hints = a.hints;
	if (a.shown) fields.shown = true;
	if (a.timedOut) fields.timedOut = true;
	if (a.combo !== undefined) fields.combo = { ...a.combo };
	return fields;
}
