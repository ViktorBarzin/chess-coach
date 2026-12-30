/**
 * The Combination's line and its judging (plan 002, "Combination";
 * ADR 0004). Pure: positions on the stored line are judged on the stored
 * scores with `judgeMistake`; a position off the line is the device
 * engine's to judge (`combo.off-line`).
 */
import { Chess } from "chess.js";
import type { MistakeDrillView } from "#/lib/views";
import { bestMoveScore, canonicalMove, judgeMistake } from "./solve";
import {
	COMBO_MAX_MOVES,
	type ComboStep,
	type MoveScore,
} from "./training-types";
import type { Colour } from "./types";

/** The position of a later Combination move, the Player to move next. */
export type ComboPosition =
	/** On the stored line: `reply` brings the board to `fen`; judged by `judgeComboMove`. */
	| {
			on: "line";
			step: ComboStep;
			reply: string;
			fen: string;
			lineMove: string;
			moveEvals: readonly MoveScore[];
	  }
	/**
	 * Off the line: `after` is the position after the Player's last move,
	 * the opponent to move; the device engine picks the reply and judges.
	 */
	| { on: "device"; step: ComboStep; after: string };

/**
 * `combo.after-first-move`, `combo.checks-pending`: Player moves the Drill
 * asks for on the line, the first included: 1 when the checks are absent
 * or the line ends after the first move, else the line's length (at most
 * COMBO_MAX_MOVES).
 */
export function comboAsked(view: MistakeDrillView): 1 | 2 | 3 {
	const length = view.combination?.length ?? 1;
	return Math.min(COMBO_MAX_MOVES, length) as 1 | 2 | 3;
}

/** A chess.js board, playing UCI moves in either castling form. */
function playOn(chess: Chess, uci: string): void {
	const move = canonicalMove(chess.fen(), uci);
	chess.move({
		from: move.slice(0, 2),
		to: move.slice(2, 4),
		promotion: move.slice(4) || undefined,
	});
}

/** The stored line's half-moves from the Drill's start: first move, then each step's reply and line move. */
function storedLine(view: MistakeDrillView): string[] {
	const combination = view.combination;
	const line = [bestMoveScore(view.moveEvals, view.colour).uci];
	if (combination === undefined) return line;
	for (const step of combination.steps) {
		if (step.step > comboAsked(view)) break;
		line.push(step.reply, step.lineMove);
	}
	return line;
}

/**
 * The next position the Player moves in, or "end" when the Combination is
 * over (`combo.after-first-move`, `combo.off-line`).
 *
 * `played` is the Player's moves this showing, `played[0]` the right first
 * move. `replies` are the opponent's moves on the board after each Player
 * move but the last (`replies[i]` answered `played[i]`); only the device
 * engine's replies off the line are read, so a caller on the line may pass
 * none.
 *
 * On the line while every move equals it (the first `bestMoveScore`, each
 * later one the step's `lineMove`); off it once one differs, also when a
 * later move transposes back. "end" after `comboAsked` moves on the line,
 * after COMBO_MAX_MOVES off it, when the checks are absent, and when the
 * Player's last move mates or stalemates.
 */
export function nextPosition(
	view: MistakeDrillView,
	played: readonly string[],
	replies: readonly string[] = [],
): ComboPosition | "end" {
	if (played.length === 0)
		throw new Error("nextPosition: the first move is not played yet");
	const asked = comboAsked(view);
	if (asked === 1 || played.length > COMBO_MAX_MOVES) return "end";
	const line = storedLine(view);
	const chess = new Chess(view.fen);
	let onLine = true;
	for (const [i, move] of played.entries()) {
		if (i > 0) {
			const reply = onLine ? line[2 * i - 1] : replies[i - 1];
			if (reply === undefined)
				throw new Error(
					`nextPosition: no reply after Player move ${i} off the line`,
				);
			playOn(chess, reply);
		}
		const expected = line[2 * i];
		if (expected === undefined || canonicalMove(chess.fen(), move) !== expected)
			onLine = false;
		playOn(chess, move);
	}
	if (chess.isCheckmate() || chess.isStalemate()) return "end";
	const step = (played.length + 1) as ComboStep;
	if (!onLine) {
		return played.length >= COMBO_MAX_MOVES
			? "end"
			: { on: "device", step, after: chess.fen() };
	}
	const stored = view.combination?.steps.find((s) => s.step === step);
	if (played.length >= asked || stored === undefined) return "end";
	return {
		on: "line",
		step,
		reply: stored.reply,
		fen: stored.fen,
		lineMove: stored.lineMove,
		moveEvals: stored.moveEvals,
	};
}

/**
 * `combo.within-5-points` on the line: one Try at a stored step, judged as
 * `judgeMistake` judges the first move (5 points, either castling form).
 */
export function judgeComboMove(
	position: Extract<ComboPosition, { on: "line" }>,
	played: string,
	colour: Colour,
): { right: boolean; best: boolean; bestUci: string; gap: number } {
	return judgeMistake(position.moveEvals, played, colour);
}

/** The first four FEN fields: the position, without the move counters. */
function key(chess: Chess): string {
	return chess.fen().split(" ").slice(0, 4).join(" ");
}

/**
 * The rest of `line` after the board's final position, when that position
 * is on `line` after at least one move; else null.
 */
function restOf(start: string, line: readonly string[], final: string) {
	const chess = new Chess(start);
	for (const [i, move] of line.entries()) {
		try {
			playOn(chess, move);
		} catch {
			// A stored line that stops being legal has nothing more to give.
			return null;
		}
		if (key(chess) === final) return line.slice(i + 1);
	}
	return null;
}

/**
 * `review.continuation` from stored data. `boardMoves` are every half-move
 * on the board from the Drill's start. When the final position is on the
 * stored line (the Combination's line, then its `tailPv`), the rest of that
 * line; else, when the Drill asks for one move, the rest of `pv` when the
 * final position is on it; else null, and the caller asks the device
 * engine.
 */
export function storedContinuation(
	view: MistakeDrillView,
	boardMoves: readonly string[],
): string[] | null {
	if (boardMoves.length === 0) return null;
	const board = new Chess(view.fen);
	for (const move of boardMoves) playOn(board, move);
	const final = key(board);
	if (view.combination !== undefined) {
		const rest = restOf(
			view.fen,
			[...storedLine(view), ...view.combination.tailPv],
			final,
		);
		if (rest !== null) return rest;
	}
	if (comboAsked(view) === 1) return restOf(view.fen, view.pv, final);
	return null;
}
