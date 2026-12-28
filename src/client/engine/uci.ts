/**
 * Reading the lines a UCI engine prints (plan 002, "Focus play rules").
 * Pure, so the parsing is tested without a Worker.
 */
import type { Colour, Score } from "#/domain/types";

/** A search result line: the score is from the side to move's view. */
export type UciLine =
	| { kind: "uciok" }
	| { kind: "readyok" }
	| { kind: "info"; score: Score; pv: string[] }
	| { kind: "bestmove"; move: string | null }
	| { kind: "other" };

/**
 * One line of engine output. An `info` line without a score, a bound
 * (`lowerbound`, `upperbound`) or a second MultiPV line is `other`: only an
 * exact main-line score is a search result.
 */
export function parseUciLine(line: string): UciLine {
	const words = line.trim().split(/\s+/);
	const head = words[0];
	if (head === "uciok") return { kind: "uciok" };
	if (head === "readyok") return { kind: "readyok" };
	if (head === "bestmove") {
		const move = words[1];
		return {
			kind: "bestmove",
			move: move && move !== "(none)" && move !== "0000" ? move : null,
		};
	}
	if (head !== "info") return { kind: "other" };
	if (words.includes("lowerbound") || words.includes("upperbound"))
		return { kind: "other" };
	const multipv = valueAfter(words, "multipv");
	if (multipv !== undefined && multipv !== "1") return { kind: "other" };
	const scoreAt = words.indexOf("score");
	if (scoreAt < 0) return { kind: "other" };
	const unit = words[scoreAt + 1];
	const value = Number(words[scoreAt + 2]);
	if (!Number.isInteger(value)) return { kind: "other" };
	const pvAt = words.indexOf("pv");
	const pv = pvAt < 0 ? [] : words.slice(pvAt + 1);
	if (unit === "cp")
		return { kind: "info", score: { cp: value, mate: null }, pv };
	if (unit === "mate")
		return { kind: "info", score: { cp: null, mate: value }, pv };
	return { kind: "other" };
}

function valueAfter(words: string[], key: string): string | undefined {
	const at = words.indexOf(key);
	return at < 0 ? undefined : words[at + 1];
}

/** The side to move in a FEN. */
export function fenSideToMove(fen: string): Colour {
	return fen.split(" ")[1] === "b" ? "black" : "white";
}

/** A score from the side to move's view, turned to White's (as 001 stores them). */
export function toWhiteScore(score: Score, sideToMove: Colour): Score {
	if (sideToMove === "white") return score;
	return {
		cp: score.cp === null ? null : -score.cp,
		mate: score.mate === null ? null : -score.mate,
	};
}
