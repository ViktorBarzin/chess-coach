/**
 * The on-device engine checks of spec 003: whether a wrong Try in an
 * Opening Drill line is within 5 points of the Repertoire move, so the
 * Player hears it was a good move (`opening-drill.wrong-try`), and how much a replacement move loses
 * against the engine's best before an edit is confirmed (`edit.shows-loss`).
 * Each position is searched to JUDGE_NODES, as play-outs are judged.
 */
import type { Colour } from "#/domain/types";
import { winChance } from "#/domain/win-chance";
import { type Engine, JUDGE_NODES } from "../engine/engine";
import { play, sideToMove } from "./moves";

function after(fen: string, uci: string): string {
	const next = play(fen, uci);
	if (next === null) throw new Error(`${uci} is not legal in ${fen}`);
	return next;
}

/** Win chance for `pov` after `uci` is played in `fen`. */
async function winAfter(
	engine: Engine,
	fen: string,
	uci: string,
	pov: Colour,
): Promise<number> {
	const next = after(fen, uci);
	const score = await engine.evaluate(next, JUDGE_NODES);
	return winChance(score, pov, sideToMove(next));
}

/**
 * Points of win chance `played` gives up against `reference` for the side
 * to move in `fen`; negative when `played` is the better move.
 */
export async function moveGap(
	engine: Engine,
	fen: string,
	reference: string,
	played: string,
): Promise<number> {
	const pov = sideToMove(fen);
	const ref = await winAfter(engine, fen, reference, pov);
	const own = await winAfter(engine, fen, played, pov);
	return ref - own;
}

/**
 * Points of win chance `uci` loses against the engine's best move in
 * `fen`: the position's score (the best move's) minus the score after
 * `uci`, never below 0.
 */
export async function lossAgainstBest(
	engine: Engine,
	fen: string,
	uci: string,
): Promise<number> {
	const pov = sideToMove(fen);
	const best = winChance(await engine.evaluate(fen, JUDGE_NODES), pov, pov);
	const own = await winAfter(engine, fen, uci, pov);
	return Math.max(0, best - own);
}
