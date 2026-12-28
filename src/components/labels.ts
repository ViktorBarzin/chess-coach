/** Names and one-line meanings of the Weakness Area candidates (GLOSSARY.md). */
import { CANDIDATES, type Candidate } from "#/domain/types";

export const CANDIDATE_LABEL: Record<Candidate, string> = {
	opening: "Opening",
	middlegame: "Middlegame",
	endgame: "Endgame",
	rushed: "Rushed Moves",
	time_trouble: "Time Trouble",
	missed_wins: "Missed Wins",
};

export const CANDIDATE_MEANING: Record<Candidate, string> = {
	opening: "Mistakes in moves 1 to 12.",
	middlegame: "Mistakes between the opening and the endgame.",
	endgame: "Mistakes once 6 or fewer pieces besides kings and pawns are left.",
	rushed: "Mistakes made quickly while plenty of clock was left.",
	time_trouble: "Mistakes made with little clock left.",
	missed_wins:
		"Winning positions that ended in a draw or loss, and wins you missed.",
};

export function isCandidate(value: string): value is Candidate {
	return (CANDIDATES as readonly string[]).includes(value);
}

export { CANDIDATES };
