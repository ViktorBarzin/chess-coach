/**
 * Which lichess puzzle themes count toward each Weakness Area, and the
 * puzzle pick (`puzzle.match`, `puzzle.never-new-twice`).
 */
import { PUZZLE_RATING_BAND, type PuzzleInfo } from "./training-types";
import { CANDIDATES, type Candidate, type Phase } from "./types";

/** Plan 002, "Puzzles". A table, so a change is one reviewed line. */
export const CANDIDATE_THEMES: Record<Candidate, readonly string[]> = {
	opening: ["opening"],
	middlegame: ["middlegame"],
	endgame: ["endgame"],
	rushed: ["defensiveMove", "quietMove", "intermezzo"],
	time_trouble: ["short", "oneMove"],
	missed_wins: [
		"advantage",
		"crushing",
		"mateIn2",
		"mateIn3",
		"mateIn4",
		"mateIn5",
	],
};

const PHASES: readonly Phase[] = ["opening", "middlegame", "endgame"];

/** The game phase a puzzle's themes name, for `focus-rule.phase-filter`. */
export function puzzlePhase(themes: readonly string[]): Phase | null {
	return PHASES.find((p) => themes.includes(p)) ?? null;
}

/** Whether `puzzle` has a theme of `candidate`. */
export function matchesCandidate(
	puzzle: PuzzleInfo,
	candidate: Candidate,
): boolean {
	return CANDIDATE_THEMES[candidate].some((t) => puzzle.themes.includes(t));
}

/** FNV-1a, 32 bits: a stable order with no storage and no Math.random. */
function hash(text: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}

/**
 * Up to `n` puzzle IDs, in a stable order made from `seed`: puzzles with a
 * theme of `candidate` (any with null), rated within 150 of `rating`, not
 * in `seen`. With null the pick takes the areas in turn, so it is mixed
 * across themes (`firstrun.puzzle-session`, `session.no-focus-fill`).
 */
export function pickPuzzles(
	puzzles: readonly PuzzleInfo[],
	candidate: Candidate | null,
	rating: number,
	seen: ReadonlySet<string>,
	n: number,
	seed: string,
): string[] {
	const ordered = puzzles
		.filter(
			(p) =>
				Math.abs(p.rating - rating) <= PUZZLE_RATING_BAND &&
				!seen.has(p.id) &&
				(candidate === null || matchesCandidate(p, candidate)),
		)
		.map((p) => ({ p, key: hash(`${seed}:${p.id}`) }))
		.sort(
			(a, b) =>
				a.key - b.key || (a.p.id < b.p.id ? -1 : a.p.id > b.p.id ? 1 : 0),
		)
		.map(({ p }) => p);
	if (candidate !== null) return ordered.slice(0, n).map((p) => p.id);

	// Each puzzle joins the first area it matches; the areas take turns.
	const buckets = new Map<Candidate | "other", PuzzleInfo[]>();
	for (const p of ordered) {
		const area = CANDIDATES.find((c) => matchesCandidate(p, c)) ?? "other";
		const bucket = buckets.get(area);
		if (bucket) bucket.push(p);
		else buckets.set(area, [p]);
	}
	const turns = [...CANDIDATES, "other" as const]
		.map((c) => buckets.get(c))
		.filter((b): b is PuzzleInfo[] => b !== undefined);
	const picked: string[] = [];
	for (let round = 0; picked.length < n; round++) {
		const before = picked.length;
		for (const bucket of turns) {
			const p = bucket[round];
			if (p !== undefined && picked.length < n) picked.push(p.id);
		}
		if (picked.length === before) break;
	}
	return picked;
}
