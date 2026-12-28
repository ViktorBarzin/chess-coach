/**
 * The training domain's shared types and constants (spec 002). Client-safe:
 * the device builds and plays the Session, the server sends reminders, and
 * both import these.
 */
import type { Candidate, Colour, Phase } from "./types";

export type DrillKind = "mistake" | "puzzle" | "opening";
/** `m:<gameId>:<ply>` | `p:<puzzleId>` | `o:<colour>:<positionKey>:<uci>` */
export type DrillId = string;
/** `schedule.grades`: Good is the best move, Hard another Solving move, Again not Solved. */
export type Grade = "again" | "hard" | "good";
/** The Focus play rule an Answer was given under. */
export type FocusRule = "none" | "rushed_wait" | "clock" | "playout";

/** Where a Drill comes from; its ID is made from it (drill-id.ts). */
export type DrillSource =
	| { kind: "mistake"; gameId: string; ply: number }
	| { kind: "puzzle"; puzzleId: string }
	| { kind: "opening"; colour: Colour; positionKey: string; uci: string };

/** The payload of a `log_entry` of kind `answer` (`answer.records`). */
export interface AnswerPayload {
	drillId: DrillId;
	/** UCI, the Player's moves only. */
	moves: string[];
	/** Time to the first move. */
	ms: number;
	solved: boolean;
	grade: Grade;
	rule: FocusRule;
	timedOut?: true;
	playout?: { moves: string[]; peakWin: number };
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
