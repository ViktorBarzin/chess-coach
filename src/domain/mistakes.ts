import { clockSpan, parseTimeControl } from "./clock";
import { fens, phases } from "./position";
import { outcome } from "./result";
import {
	type Candidate,
	type Colour,
	type FoundMistake,
	type GameForAnalysis,
	MISTAKE_LOSS,
	type MistakeScan,
	type PositionEval,
	type Tag,
	type Thresholds,
} from "./types";
import { sideToMove, winChance } from "./win-chance";

/** A move that drops `loss` points of win chance is a Mistake (10 is, 9.9 is not). */
export function isMistake(loss: number): boolean {
	return loss >= MISTAKE_LOSS;
}

/**
 * The Mistakes of `colour` in a Game, with loss, phase, tags and area, plus
 * its Game flag. `evals` holds one row per position, plies 0..n. The win
 * chance before a move is the eval of its position (the win after the best
 * move); after it, the eval of the next position.
 */
export function findMistakes(
	game: GameForAnalysis,
	evals: PositionEval[],
	colour: Colour,
	t: Thresholds,
): MistakeScan {
	const n = game.moves.length;
	const byPly = new Map(evals.map((e) => [e.ply, e]));
	const win = (ply: number): number => {
		const e = byPly.get(ply);
		if (!e) throw new Error(`game ${game.id}: no eval for ply ${ply}`);
		return winChance(e, colour, sideToMove(ply));
	};
	const positions = fens(game.moves);
	const phaseOf = phases(game.moves);
	const baseCs = parseTimeControl(game.timeControl)?.baseCs ?? null;

	const mistakes: FoundMistake[] = [];
	for (let ply = colour === "white" ? 0 : 1; ply < n; ply += 2) {
		const winBefore = win(ply);
		const winAfter = win(ply + 1);
		const loss = winBefore - winAfter;
		if (!isMistake(loss)) continue;

		const best = byPly.get(ply)?.best;
		if (!best) throw new Error(`game ${game.id}: no best move at ply ${ply}`);
		const span =
			game.clocksCs && baseCs !== null
				? clockSpan(game.clocksCs, game.timeControl, ply)
				: null;
		const tags: Tag[] = [];
		if (span && baseCs !== null) {
			if (
				span.spentCs < t.rushedS[game.timeClass] * 100 &&
				span.leftBeforeCs > baseCs / 2
			) {
				tags.push("rushed");
			}
			if (span.leftBeforeCs < t.timeTroubleShare * baseCs) {
				tags.push("time_trouble");
			}
		}
		if (winBefore >= t.winningLine) tags.push("missed_win");
		const phase = phaseOf[ply] as FoundMistake["phase"];

		mistakes.push({
			ply,
			colour,
			fen: positions[ply] as string,
			played: game.moves[ply] as string,
			best,
			winBefore,
			winAfter,
			loss,
			phase,
			tags,
			area: areaOf(tags, phase),
			clockLeftCs: span?.leftBeforeCs ?? null,
			spentCs: span?.spentCs ?? null,
		});
	}

	let peakWin = 0;
	for (let ply = 0; ply <= n; ply++) peakWin = Math.max(peakWin, win(ply));
	const result = outcome(
		colour === "white" ? game.whiteResult : game.blackResult,
	);
	return {
		mistakes,
		flag: {
			colour,
			peakWin,
			result,
			missedWin: peakWin >= t.winningLine && result !== "win",
		},
	};
}

/** The one area a Mistake counts toward: the first tag that applies in this order, else its phase. */
function areaOf(tags: Tag[], phase: FoundMistake["phase"]): Candidate {
	if (tags.includes("missed_win")) return "missed_wins";
	if (tags.includes("time_trouble")) return "time_trouble";
	if (tags.includes("rushed")) return "rushed";
	return phase;
}
