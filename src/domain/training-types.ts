/**
 * The training domain's shared types and constants (spec 002). Client-safe:
 * the device builds and plays the Session, the server sends reminders, and
 * both import these.
 */
import type { Candidate, Colour, Phase } from "./types";

export type DrillKind = "mistake" | "puzzle" | "opening";
/** `m:<gameId>:<ply>` | `p:<puzzleId>` | `o:<colour>:<positionKey>:<uci>` */
export type DrillId = string;
/**
 * `schedule.grades-tries`: Good is Solved with the best move and no Hint,
 * Hard is Solved with another right move or after a Hint, Again is not
 * Solved. A later Try never improves the grade.
 */
export type Grade = "again" | "hard" | "good";
/** The Focus play rule an Answer was given under. */
export type FocusRule = "none" | "rushed_wait" | "clock" | "playout";

/** Where a Drill comes from; its ID is made from it (drill-id.ts). */
export type DrillSource =
	| { kind: "mistake"; gameId: string; ply: number }
	| { kind: "puzzle"; puzzleId: string }
	| { kind: "opening"; colour: Colour; positionKey: string; uci: string };

/**
 * The payload of a `log_entry` of kind `answer` (`answer.records`). One per
 * showing of a Drill, saved as soon as its grade is final
 * (`answer.when-final`): at the first wrong Try, at Show answer, when the
 * clock runs out, or when the Drill is Solved. The optional fields are left
 * out when they do not apply, so Answers written before them parse unchanged.
 */
export interface AnswerPayload {
	drillId: DrillId;
	/**
	 * UCI, the Player's moves only, up to the moment the grade was final: an
	 * Answer saved at a wrong first Try ends with that wrong move.
	 */
	moves: string[];
	/** Time to the first Try. */
	ms: number;
	solved: boolean;
	grade: Grade;
	rule: FocusRule;
	timedOut?: true;
	/** `answer.records`: the first Try at some step was wrong (`solve.first-try`). */
	wrongTry?: true;
	/** `answer.records`: the most Hint steps used at any step before the Answer was saved. */
	hints?: 1 | 2;
	/** `answer.records`: Show answer was used. */
	shown?: true;
	playout?: { moves: string[]; peakWin: number };
	/** `answer.combination`: only for a Mistake Drill that went on as a Combination. */
	combo?: ComboAttempt;
}

/** A later Player move of a Combination; the first move is step 1. */
export type ComboStep = 2 | 3;
/** What went wrong first at a later move (`combo.grade`). */
export type ComboSlip = "wrong" | "hint" | "shown" | "clock";
/** How a Combination went past its first move (`combo.grade`, `answer.combination`). */
export interface ComboAttempt {
	/** Player moves the Combination asked for, the first included. */
	asked: 2 | 3;
	/** The first later move with a wrong first Try, a Hint, Show answer or the clock at zero. */
	slipAt: ComboStep | null;
	slip: ComboSlip | null;
	/** The Player left the engine line (`combo.off-line`). */
	offLine: boolean;
}

/** Hint steps used at one move: 1 marks the piece, 2 also its target square (`solve.hint`). */
export type HintStep = 0 | 1 | 2;

/** What happened while the Player worked on one Drill, the input of `gradeDrill`. */
export interface Attempt {
	/** The first Try at some step was wrong. */
	wrongTry: boolean;
	/** Show answer was used. */
	shown: boolean;
	/** The Time Trouble clock ran out. */
	timedOut: boolean;
	/** The most Hint steps used at any step. */
	hints: HintStep;
	/** Solved with the engine's best move or the puzzle's own moves. */
	best: boolean;
	/** Missed Wins: how the play-out after a first-Try solve ended. */
	playout?: "reached" | "failed";
	/** A Mistake Drill that went on as a Combination; the fields above are its first move's. */
	combo?: ComboAttempt;
}

/** What the scheduler and the Session builder need of one Answer. */
export interface AnswerFact {
	/** The log entry's id, the tie-break after `madeAt`. */
	id: string;
	drillId: DrillId;
	/** ISO instant. */
	madeAt: string;
	grade: Grade;
	ms: number;
}

/** What the Session builder needs of one Drill. */
export interface DrillInfo {
	id: DrillId;
	kind: DrillKind;
	area: Candidate | null;
	phase: Phase | null;
	/** ISO instant. */
	addedAt: string;
	/** The end of the Drill's Game, newest first among new Drills; null for others. */
	gameEndTime: string | null;
	/** Seconds this Drill costs in the Session; `secondsPerDrill` when absent. */
	costSeconds?: number;
	/** Opening Drills: Games that reached the position (opening-drill.new-limit). */
	reached?: number;
}

export interface PuzzleInfo {
	id: string;
	fen: string;
	/** UCI; the first move is the opponent's. */
	moves: string[];
	rating: number;
	themes: string[];
}

/** One legal move's stored score, from White's side (001 `move_eval`). */
export interface MoveScore {
	uci: string;
	cp: number | null;
	mate: number | null;
}

/** One day in the Player's time zone: `date` is `YYYY-MM-DD`, `[start, end)`. */
export interface LocalDay {
	date: string;
	start: Date;
	end: Date;
}

export type SessionReason = "due" | "new" | "focus" | "retry";

export interface SessionItem {
	drillId: DrillId;
	reason: SessionReason;
	answered: boolean;
}

/** Today's Session, derived and never stored. */
export interface SessionPlan {
	day: string;
	items: SessionItem[];
	estimatedSeconds: number;
	/** Every item answered. */
	done: boolean;
}

export interface SessionInput {
	day: LocalDay;
	drills: readonly DrillInfo[];
	answers: readonly AnswerFact[];
	focus: Candidate | null;
	newLimit: number;
	secondsPerDrill: number;
	budgetSeconds: number;
	puzzles: readonly PuzzleInfo[];
	/** The Player's puzzle rating (`puzzle.player-rating`). */
	rating: number;
	/** Makes puzzle picks stable without storage, such as the Player's id. */
	seed: string;
	/** How many times the Player asked for more today (`session.more`). */
	more: number;
	/** The plan shown so far, so a rebuild keeps answered and current items in place. */
	previous?: readonly SessionItem[];
	/**
	 * The item on the board; new Drills join right after it
	 * (`firstrun.mistakes-join`). Its reason matters: a Drill answered Again
	 * is also in the plan as a `retry`.
	 */
	current?: Pick<SessionItem, "drillId" | "reason"> | null;
	/** True before the Player's first Game is Analysed (`firstrun.puzzle-session`). */
	firstRun: boolean;
}

/** `schedule.new-limit` default. */
export const NEW_LIMIT_DEFAULT = 10;
/** `session.time-budget`: per Drill before there is history. */
export const SECONDS_PER_DRILL_DEFAULT = 40;
/** About 15 minutes. */
export const SESSION_BUDGET_SECONDS = 900;
/** `solve.within-5-points`. */
export const SOLVE_POINTS = 5;
/** `focus-rule.rushed-wait`. */
export const RUSHED_WAIT_MS = 5000;
/** `focus-rule.time-trouble-clock`: per move to find. */
export const CLOCK_MS = 10000;
/** `focus-rule.missed-wins-playout`: win chance that ends a play-out Solved. */
export const PLAYOUT_TARGET = 90;
export const PLAYOUT_MAX_MOVES = 15;
/** `puzzle.match`. */
export const PUZZLE_RATING_BAND = 150;
/** `puzzle.player-rating` with no Games. */
export const PUZZLE_RATING_DEFAULT = 1500;
/** An Opening Drill line costs this per Player move. */
export const OPENING_SECONDS_PER_MOVE = 4;
/** `combo.after-first-move`: Player moves a Combination asks for at most. */
export const COMBO_MAX_MOVES = 3;
/** `review.continuation`: half-moves of the device engine's line in the Review. */
export const REVIEW_DEVICE_PLIES = 8;
/** `combo.verdict`. */
export const COMBO_HARD_REASON =
	"Your first move was right, but not every move after it, so this counts as Hard.";
