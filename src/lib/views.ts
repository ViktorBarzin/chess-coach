/**
 * The wire types server functions return to the UI. Client-safe; dates are
 * ISO strings.
 */
import type { Band, RepertoireData } from "#/domain/repertoire-types";
import type {
	AnswerFact,
	DrillId,
	DrillInfo,
	MoveScore,
	PuzzleInfo,
} from "#/domain/training-types";
import type {
	AreaCosts,
	Candidate,
	Colour,
	Phase,
	Tag,
	Thresholds,
	TimeClass,
} from "#/domain/types";

export interface LinkedAccountView {
	username: string;
	linkedAt: string;
	lastCheckAt: string | null;
	backfillState: "running" | "done";
}

export interface SettingsView {
	timeZone: string;
	focusOverride: Candidate | null;
	targetRating: { blitz: number | null; rapid: number | null };
	/** `schedule.new-limit`. */
	newLimit: number;
	/** `HH:MM` in `timeZone`, or null when reminders are off. */
	reminderTime: string | null;
	/** 005 `push.switch`; on unless the Player turned it off (`push.default-on`). */
	gameNotifications: boolean;
}

/** What a tap on "Check for new Games" did (005 contracts/games-functions.md). */
export type CheckNowResult =
	| { state: "started" }
	| { state: "running" }
	| { state: "cooldown"; until: string }
	| { state: "backoff"; until: string }
	| { state: "no-account" };

/** The status line under the button (005 `status.line`, `report.eta`). */
export interface CheckStatusView {
	/** The latest Import Check of the active Linked Account, whoever started it. */
	latest: null | {
		startedBy: "app" | "player";
		startedAt: string;
		state: "running" | "finished" | "failed";
		/** When it finished, or failed when `state` is failed; null while running. */
		finishedAt: string | null;
		/** The new Games it found (its import_check_game rows). */
		newGames: number;
		/** Of those, the ones waiting or being Analysed. */
		pending: number;
	};
	/** The end of the 1-minute cooldown (`check.cooldown`), if still ahead. */
	cooldownUntil: string | null;
	/** When chess.com lets the app ask again (`check.respects-backoff`), if ahead. */
	backoffUntil: string | null;
	/** Minutes left, whole and at least 1, per priority-0 Game of the Player still queued or running. */
	eta: Record<string, number>;
}

export interface MeView {
	playerId: string;
	account: LinkedAccountView | null;
	setAside: { username: string; setAsideAt: string }[];
	settings: SettingsView;
}

export type LinkResultView =
	| { kind: "linked"; username: string; resumed: boolean }
	| { kind: "not_found"; username: string }
	| { kind: "chesscom_busy"; retryAt: string }
	| { kind: "invalid" };

export interface BackfillView {
	state: "none" | "running" | "done";
	total: number | null;
	imported: number;
	analysed: number;
	failed: number;
	etaSeconds: number | null;
	delayedUntil: string | null;
	noGames: boolean;
}

export interface WeaknessView {
	games: number;
	thresholds: Thresholds;
	areas: { candidate: Candidate; cost: number; mistakes: number }[];
}

export interface MistakeView {
	gameId: string;
	ply: number;
	url: string;
	endTime: string;
	colour: Colour;
	fen: string;
	played: string;
	best: string;
	pv: string[];
	winBefore: number;
	winAfter: number;
	loss: number;
	phase: Phase;
	tags: Tag[];
	area: Candidate;
	clockLeftCs: number | null;
	spentCs: number | null;
	ready: boolean;
}

export interface FocusView {
	state: "picked" | "too_few";
	weekStart: string | null;
	costs: { candidate: Candidate; cost: number }[];
	auto: Candidate | null;
	override: Candidate | null;
	effective: Candidate | null;
	games: number;
	needed: number;
}

export interface ProgressView {
	ratings: {
		timeClass: TimeClass;
		points: { at: string; rating: number; gameId: string }[];
	}[];
	areaWeeks: { weekStart: string; games: number; costs: AreaCosts }[];
	targets: { blitz: number | null; rapid: number | null };
}

/** What the board needs to play one Mistake Drill (`drill.mistake-board`). */
export interface MistakeDrillView {
	id: DrillId;
	gameId: string;
	ply: number;
	/** The Game on chess.com (`drill.game-context`). */
	url: string;
	endTime: string;
	/** The Player's side, which is to move. */
	colour: Colour;
	/** The position before the Mistake. */
	fen: string;
	/** The move the Player made in the Game. */
	played: string;
	best: string;
	/** The engine's line from the position, best move first (`review.continuation`). */
	pv: string[];
	/** Every legal move's stored score, from White's side (`solve.within-5-points`). */
	moveEvals: MoveScore[];
	winBefore: number;
	phase: Phase;
	area: Candidate;
	tags: Tag[];
	/** The Combination checks; absent until the `combination` row exists (`combo.checks-pending`). */
	combination?: CombinationView;
}

/** A later move of a Combination (`combination_step` with its move scores). */
export interface CombinationStepView {
	step: 2 | 3;
	/** UCI, the opponent's move into this step. */
	reply: string;
	/** The position after `reply`, with the Player to move. */
	fen: string;
	/** UCI, the engine line's move at this step. */
	lineMove: string;
	/** Every legal move's score, from White's side, sorted by uci. */
	moveEvals: MoveScore[];
}

/** A Mistake's Combination checks (001 `combination`, 004 `mirror.combination`). */
export interface CombinationView {
	/** Player moves on the line, the first included. */
	length: 1 | 2 | 3;
	steps: CombinationStepView[];
	/** UCI, the engine line after the last Player move (`review.continuation`). */
	tailPv: string[];
}

/**
 * Everything the device needs to build and play today's Session: the inputs
 * of `buildSession` and the boards of the Drills in it. The Session itself
 * is derived on the device, never stored.
 */
export interface TrainingView {
	/** Today's date in `timeZone`, `YYYY-MM-DD`. */
	day: string;
	timeZone: string;
	/** The effective Focus this week. */
	focus: Candidate | null;
	newLimit: number;
	/** `puzzle.player-rating`. */
	rating: number;
	/** Win chance at or above which a Missed Wins play-out starts. */
	winningLine: number;
	/** The Player's Drills that are not retired. */
	drills: DrillInfo[];
	/** Every Answer of those Drills. */
	answers: AnswerFact[];
	/** Puzzles a Session may add as new, plus every puzzle in `drills`. */
	puzzles: PuzzleInfo[];
	/** True before the Player's first Game is Analysed (`firstrun.puzzle-session`). */
	firstRun: boolean;
	/** Both colours' base trees and the Player's edits (003). */
	repertoire: RepertoireData;
}

/** What the Repertoire page shows (spec 003). */
export interface RepertoireView {
	data: RepertoireData;
	backfillDone: boolean;
	/** The explorer band of the Player's rating; null before there is one. */
	band: Band | null;
}
