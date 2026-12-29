/**
 * The Repertoire's shared types and constants (spec 003). Client-safe: the
 * server builds the base trees, and the device derives the effective trees,
 * Opening Drills and lines from them.
 */
import type { DrillId } from "./training-types";
import type { Colour } from "./types";

/** First four FEN fields; en passant square kept only when an en passant capture is legal. A valid FEN once " 0 1" is appended. */
export type PositionKey = string;
export type Band = 1000 | 1200 | 1400 | 1600 | 1800 | 2000 | 2200 | 2500;
export const BANDS: readonly Band[] = [
	1000, 1200, 1400, 1600, 1800, 2000, 2200, 2500,
];
/** How the message of a refused edit starts; the client reads it to not retry. */
export const EDIT_REFUSED = "repertoire edit refused";
/** `repertoire.depth`. */
export const REPERTOIRE_LAST_MOVE = 12;
/** `repertoire.most-played`, `repertoire.depth`. */
export const REPERTOIRE_MIN_GAMES = 2;
/** `repertoire.corrected`, `edit.shows-loss`. */
export const CORRECTION_POINTS = 10;
/** `repertoire.opponent-replies`. */
export const EXPLORER_MIN_SHARE = 0.05;
/** `explorer.cached`. */
export const EXPLORER_FRESH_DAYS = 30;
/** US2.2, under 500. */
export const OPPONENT_MOVE_MS = 300;

export type MoveSource =
	| "most_played"
	| "correction"
	| "reply_answer"
	| "edit_extension";
export type ReplySource = "games" | "explorer";

export interface Results {
	w: number;
	d: number;
	l: number;
}

export interface BaseNode {
	reached: number;
	results: Results;
	ply: number;
	move?: { uci: string; source: MoveSource };
	replies?: { uci: string; source: ReplySource; share?: number }[];
}

export interface BaseTree {
	colour: Colour;
	builtAt: string;
	seq: number;
	/** "unavailable" when the build ran with no lichess token or the explorer refused. */
	explorer: "used" | "unavailable";
	nodes: Record<PositionKey, BaseNode>;
}

export type RepertoireEditOp =
	| "replace"
	| "add_reply"
	| "remove_reply"
	| "reset";

/** reset with no uci resets the move slot (colour,key,"move"); with uci the reply slot (colour,key,uci). */
export interface RepertoireEditPayload {
	colour: Colour;
	positionKey: PositionKey;
	op: RepertoireEditOp;
	uci?: string;
}

export interface RepertoireEditEntry {
	id: string;
	madeAt: string;
	payload: RepertoireEditPayload;
}

export interface EffectiveNode {
	reached: number;
	results: Results;
	ply: number;
	move?: { uci: string; source: MoveSource | "edit" };
	replies?: { uci: string; source: ReplySource | "edit"; share?: number }[];
	/** Below an edit the base does not hold yet: "the rest of this line is being built". */
	pending?: true;
}

/** Only nodes reachable from START_KEY through effective moves and replies. */
export interface EffectiveTree {
	colour: Colour;
	nodes: Record<PositionKey, EffectiveNode>;
}

export interface GameLine {
	gameId: string;
	colour: Colour;
	uci: string[];
	result: "win" | "draw" | "loss";
}

export interface PlyEval {
	cp: number | null;
	mate: number | null;
	best: string | null;
}

export interface ExplorerAnswer {
	total: number;
	moves: { uci: string; games: number }[];
}

export type Need =
	| { kind: "explorer"; key: PositionKey; band: Band }
	| { kind: "eval"; key: PositionKey };

export interface BuildInput {
	colour: Colour;
	games: readonly GameLine[];
	/** position_eval rows of each Game by ply (index = ply). */
	evals: Readonly<Record<string, readonly PlyEval[]>>;
	repertoireEvals: Readonly<Record<PositionKey, PlyEval>>;
	/** Cached explorer answers for `band`, by position; one past 30 days builds until its refresh arrives. */
	explorer: Readonly<Record<PositionKey, ExplorerAnswer>>;
	explorerAvailable: boolean;
	edits: readonly RepertoireEditEntry[];
	band: Band;
	builtAt: string;
	seq: number;
}

export interface OpeningDrill {
	id: DrillId;
	colour: Colour;
	positionKey: PositionKey;
	uci: string;
	reached: number;
}

export interface LineStep {
	positionKey: PositionKey;
	uci: string;
	by: "player" | "opponent";
	drillId?: DrillId;
}

export interface Line {
	colour: Colour;
	steps: LineStep[];
}

/** One Try at a line's Player move: `right` when it is the Repertoire move `expected`. */
export interface LineJudgement {
	right: boolean;
	expected: string;
}

/** What the device needs to derive both effective trees. */
export interface RepertoireData {
	bases: BaseTree[];
	edits: RepertoireEditEntry[];
}
