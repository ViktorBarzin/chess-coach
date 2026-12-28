import {
	type AreaCosts,
	CANDIDATES,
	type CostInput,
	type FocusPick,
	type Outcome,
} from "./types";

/** A Focus needs at least this many Analysed Games. */
export const FOCUS_MIN_GAMES = 10;

const RESULT_SCORE: Record<Outcome, number> = { win: 100, draw: 50, loss: 0 };

/**
 * The cost per Weakness Area candidate in points of win chance per Game.
 * Each Mistake's loss goes to its one area. A Missed Win Game with no
 * Missed Wins Mistake adds its peak win chance minus its result score
 * (100 win, 50 draw, 0 loss) to missed_wins. The caller passes the Mistakes
 * of the given Games only. Every candidate is 0 with no Games.
 */
export function areaCosts(input: CostInput): AreaCosts {
	const costs = Object.fromEntries(CANDIDATES.map((c) => [c, 0])) as AreaCosts;
	const games = input.games.length;
	if (games === 0) return costs;

	const withMissedWinMistake = new Set<string>();
	for (const m of input.mistakes) {
		costs[m.area] += m.loss;
		if (m.area === "missed_wins") withMissedWinMistake.add(m.gameId);
	}
	for (const { gameId, flag } of input.games) {
		if (flag.missedWin && !withMissedWinMistake.has(gameId)) {
			costs.missed_wins += flag.peakWin - RESULT_SCORE[flag.result];
		}
	}
	for (const c of CANDIDATES) costs[c] /= games;
	return costs;
}

/**
 * The week's Focus: the candidate with the highest cost, ties broken by
 * CANDIDATES order. With fewer than 10 Analysed Games, how many more it needs.
 */
export function pickFocus(costs: AreaCosts, analysedGames: number): FocusPick {
	if (analysedGames < FOCUS_MIN_GAMES) {
		return { kind: "too_few", needed: FOCUS_MIN_GAMES - analysedGames };
	}
	let best = CANDIDATES[0] as (typeof CANDIDATES)[number];
	for (const c of CANDIDATES) if (costs[c] > costs[best]) best = c;
	return { kind: "picked", candidate: best };
}
