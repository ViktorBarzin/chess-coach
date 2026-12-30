/**
 * The properties the Combination e2e runs rely on (scripts/combination-fixture.ts):
 * a real position whose stored scores make the line unambiguous, and an
 * off-line move after which the device engine's reply cannot matter.
 */
import { describe, expect, test } from "bun:test";
import { Chess } from "chess.js";

import { bestMoveScore, judgeMistake } from "#/domain/solve";
import type { MoveScore } from "#/domain/training-types";
import { winChance } from "#/domain/win-chance";

import { COMBO_FIXTURE as F } from "./combination-fixture";

function uci(m: { from: string; to: string; promotion?: string }): string {
	return `${m.from}${m.to}${m.promotion ?? ""}`;
}

function legal(chess: Chess): string[] {
	return chess.moves({ verbose: true }).map(uci).sort();
}

function play(chess: Chess, move: string): void {
	chess.move({
		from: move.slice(0, 2),
		to: move.slice(2, 4),
		promotion: move.length > 4 ? move.slice(4) : undefined,
	});
}

function mateInOne(chess: Chess): boolean {
	return legal(chess).some((m) => {
		const next = new Chess(chess.fen());
		play(next, m);
		return next.isCheckmate();
	});
}

const sorted = (evals: MoveScore[]) => evals.map((e) => e.uci);
const OPP = F.colour === "white" ? "black" : "white";

describe("COMBO_FIXTURE", () => {
	test("002 combo.after-first-move: a real position where the first move is the stored best and the move played a Mistake", () => {
		const chess = new Chess(F.fen);
		expect(chess.turn()).toBe(F.colour === "white" ? "w" : "b");
		expect(sorted(F.moveEvals)).toEqual(legal(chess));
		expect(bestMoveScore(F.moveEvals, F.colour).uci).toBe(F.first);
		expect(judgeMistake(F.moveEvals, F.played, F.colour).right).toBe(false);
		const win = (u: string) =>
			winChance(
				F.moveEvals.find((e) => e.uci === u) as MoveScore,
				F.colour,
				OPP,
			);
		expect(win(F.first) - win(F.played)).toBeGreaterThanOrEqual(10);
	});

	test("002 combo.within-5-points: on the line, the line's moves and the step-2 alternative are right and each step's wrong move is not", () => {
		expect(F.steps).toHaveLength(2);
		expect(F.stepEvals).toHaveLength(2);
		const chess = new Chess(F.fen);
		play(chess, F.first);
		F.steps.forEach((s, i) => {
			play(chess, s.reply);
			const evals = F.stepEvals[i] as MoveScore[];
			expect(sorted(evals)).toEqual(legal(chess));
			const line = judgeMistake(evals, s.lineMove, F.colour);
			expect(line.right && line.best).toBe(true);
			expect(judgeMistake(evals, s.wrong, F.colour).right).toBe(false);
			if (i === 0) {
				expect(F.altMove2).not.toBe(s.lineMove);
				expect(judgeMistake(evals, F.altMove2, F.colour).right).toBe(true);
			}
			play(chess, s.lineMove);
		});
		// The line's third move mates, or wins clearly.
		const last = F.stepEvals[1] as MoveScore[];
		const third = last.find((e) => e.uci === F.steps[1]?.lineMove);
		expect(
			chess.isCheckmate() || winChance(third as MoveScore, F.colour, OPP) >= 90,
		).toBe(true);
		// The tail is legal from the line's end, and empty once the game is over.
		if (chess.isGameOver()) expect(F.tailPv).toEqual([]);
		for (const m of F.tailPv) play(chess, m);
	});

	test("002 combo.off-line: after the step-2 alternative every opponent reply leaves the Player a mate in one", () => {
		const chess = new Chess(F.fen);
		play(chess, F.first);
		play(chess, F.steps[0]?.reply as string);
		play(chess, F.altMove2);
		expect(chess.isGameOver()).toBe(false);
		const replies = legal(chess);
		expect(replies.length).toBeGreaterThan(0);
		for (const reply of replies) {
			const next = new Chess(chess.fen());
			play(next, reply);
			expect(mateInOne(next)).toBe(true);
		}
	});
});
