import type { Colour, Score } from "./types";

/** Centipawns beyond this count as this much; a mate counts as the full amount. */
const CP_CAP = 1000;
/** The lichess win-chance slope. */
const SLOPE = 0.00368208;

/** The side to move before move `ply` (0-based): White on even plies. */
export function sideToMove(ply: number): Colour {
	return ply % 2 === 0 ? "white" : "black";
}

/**
 * Win chance in points, 0 to 100, for `pov`, by the lichess formula
 * 50 + 50 * (2 / (1 + exp(-0.00368208 * cp)) - 1). `score` is from White's
 * side; cp is clamped to +-1000 and a mate scores +-1000 for the side that
 * mates. `mate = 0` means `sideToMove` is checkmated.
 */
export function winChance(
	score: Score,
	pov: Colour,
	sideToMove: Colour,
): number {
	const white = whiteCp(score, sideToMove);
	const cp = pov === "white" ? white : -white;
	return 50 + 50 * (2 / (1 + Math.exp(-SLOPE * cp)) - 1);
}

function whiteCp(score: Score, sideToMove: Colour): number {
	if (score.mate !== null) {
		if (score.mate > 0) return CP_CAP;
		if (score.mate < 0) return -CP_CAP;
		return sideToMove === "white" ? -CP_CAP : CP_CAP;
	}
	if (score.cp === null) {
		throw new Error("a score needs cp or mate");
	}
	return Math.max(-CP_CAP, Math.min(CP_CAP, score.cp));
}
