/**
 * Judging Combination moves off the stored line with the device engine
 * (plan 002, "Combination"; ADR 0004). Each search runs to JUDGE_NODES, so
 * the same position gets the same verdict on every device.
 */
import { canonicalMove } from "#/domain/solve";
import { REVIEW_DEVICE_PLIES, SOLVE_POINTS } from "#/domain/training-types";
import type { Score } from "#/domain/types";
import { winChance } from "#/domain/win-chance";
import { type Engine, JUDGE_NODES } from "../engine/engine";
import { play, sideToMove } from "./moves";

/** Win chances are floats; a gap this close to 5 points counts as on it (as `judgeMistake`). */
const FLOAT_SLACK = 1e-9;

/** A finished search of one off-line position. */
export interface DeviceSearch {
	/** The engine's best move: Hint and Show answer point at it; null when the side to move has none. */
	best: string | null;
	/** Starts with `best`. */
	pv: string[];
	/** From White's side. */
	score: Score;
}

/** The search of `fen` the Player's move is judged against; start it while the Player thinks. */
export async function searchPosition(
	engine: Engine,
	fen: string,
): Promise<DeviceSearch> {
	const { move, pv, score } = await engine.analyse(fen, JUDGE_NODES);
	return { best: move, pv, score };
}

/**
 * `combo.within-5-points` off the line: `played` is right when it gives up
 * at most 5 points of win chance against the search's best move. The
 * search's score is the best move's, so only the position after `played`
 * needs a JUDGE_NODES search, which keeps the verdict within
 * `outcome.combination-verdict`'s second.
 */
export async function judgeDeviceMove(
	engine: Engine,
	fen: string,
	search: { best: string; score: Score },
	played: string,
): Promise<{ right: boolean; best: boolean }> {
	const move = canonicalMove(fen, played);
	if (move === search.best) return { right: true, best: true };
	const pov = sideToMove(fen);
	const bestWin = winChance(search.score, pov, pov);
	const next = play(fen, move);
	if (next === null) throw new Error(`${move} is not legal in ${fen}`);
	const own = winChance(
		await engine.evaluate(next, JUDGE_NODES),
		pov,
		sideToMove(next),
	);
	return { right: bestWin - own <= SOLVE_POINTS + FLOAT_SLACK, best: false };
}

/** The opponent's reply in `after` (the position after the Player's right move), or null when it has none. */
export async function deviceReply(
	engine: Engine,
	after: string,
): Promise<string | null> {
	return (await engine.analyse(after, JUDGE_NODES)).move;
}

/** `review.continuation` off the stored lines: the engine's line from `finalFen`, cut to REVIEW_DEVICE_PLIES. */
export async function deviceContinuation(
	engine: Engine,
	finalFen: string,
): Promise<string[]> {
	const { pv } = await engine.analyse(finalFen, JUDGE_NODES);
	return pv.slice(0, REVIEW_DEVICE_PLIES);
}
