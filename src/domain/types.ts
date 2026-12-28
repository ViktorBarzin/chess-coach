/**
 * The domain's shared types and constants. Client-safe: the server runs the
 * domain now and the device runs it in 004. No imports.
 */

export type Colour = "white" | "black";
export type TimeClass = "blitz" | "rapid";
export type Phase = "opening" | "middlegame" | "endgame";
/** A Mistake's tags. A Mistake may have several. */
export type Tag = "rushed" | "time_trouble" | "missed_win";
/** A Weakness Area candidate. Each Mistake counts toward exactly one. */
export type Candidate = Phase | "rushed" | "time_trouble" | "missed_wins";

/** Every candidate, in tie-break order: earlier wins a tie. */
export const CANDIDATES: readonly Candidate[] = [
	"missed_wins",
	"time_trouble",
	"rushed",
	"opening",
	"middlegame",
	"endgame",
];

/** A move that drops at least this many win-chance points is a Mistake. */
export const MISTAKE_LOSS = 10;

export type Outcome = "win" | "draw" | "loss";

/**
 * An engine score from White's side. `mate > 0`: White mates in `mate`;
 * `mate = 0`: the side to move is checkmated. A stalemate or another drawn
 * final position is `cp = 0`.
 */
export interface Score {
	cp: number | null;
	mate: number | null;
}

/**
 * The evaluation of the position before move `ply` (0-based index of the
 * move about to be played). A Game of n moves has rows 0..n; row n is the
 * final position.
 */
export interface PositionEval extends Score {
	ply: number;
	best: string | null;
	pv: string[];
}

/** One legal move of a Mistake position, searched on its own. */
export interface MoveEval extends Score {
	ply: number;
	uci: string;
	nodes: number;
}

/** The Weakness Area thresholds, from `app_setting`. */
export interface Thresholds {
	/** A move made in less than this many seconds is rushed. */
	rushedS: { blitz: number; rapid: number };
	/** Time trouble: clock below this share of the starting time. */
	timeTroubleShare: number;
	/** Win chance at or above this is a winning position (Missed Win). */
	winningLine: number;
}

export interface GameForAnalysis {
	id: string;
	/** UCI moves. */
	moves: string[];
	/** Clock after each move in centiseconds, or null when absent. */
	clocksCs: number[] | null;
	timeControl: string;
	timeClass: TimeClass;
	whiteResult: string;
	blackResult: string;
}

export interface FoundMistake {
	ply: number;
	colour: Colour;
	fen: string;
	played: string;
	best: string;
	winBefore: number;
	winAfter: number;
	loss: number;
	phase: Phase;
	tags: Tag[];
	area: Candidate;
	clockLeftCs: number | null;
	spentCs: number | null;
}

/** One side's Game-level result and Missed Win flag. */
export interface GameFlag {
	colour: Colour;
	peakWin: number;
	missedWin: boolean;
	result: Outcome;
}

export interface MistakeScan {
	mistakes: FoundMistake[];
	flag: GameFlag;
}

export interface CostInput {
	games: { gameId: string; flag: GameFlag }[];
	mistakes: { gameId: string; loss: number; area: Candidate }[];
}

export type AreaCosts = Record<Candidate, number>;

export type FocusPick =
	| { kind: "picked"; candidate: Candidate }
	| { kind: "too_few"; needed: number };
