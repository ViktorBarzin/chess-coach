/**
 * Which lichess puzzle themes count toward each Weakness Area, and the
 * puzzle pick (`puzzle.match`, `puzzle.never-new-twice`). Stub: the domain
 * owner fills it.
 */
import type { PuzzleInfo } from "./training-types";
import type { Candidate, Phase } from "./types";

export const CANDIDATE_THEMES: Record<Candidate, readonly string[]> = {
	opening: [],
	middlegame: [],
	endgame: [],
	rushed: [],
	time_trouble: [],
	missed_wins: [],
};

export function puzzlePhase(_themes: readonly string[]): Phase | null {
	throw new Error("002: not built yet");
}

/** Up to `n` puzzle IDs, in a stable order made from `seed`. */
export function pickPuzzles(
	_puzzles: readonly PuzzleInfo[],
	_candidate: Candidate | null,
	_rating: number,
	_seen: ReadonlySet<string>,
	_n: number,
	_seed: string,
): string[] {
	throw new Error("002: not built yet");
}
