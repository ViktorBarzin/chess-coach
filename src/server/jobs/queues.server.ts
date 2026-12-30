/**
 * The pg-boss queues and their payloads, shared by every module that sends
 * or handles a job. The pipeline owner may add queue options here but keeps
 * these names and shapes.
 */
import type { Band } from "#/domain/repertoire-types";
import type { Db } from "#/server/db.server";

export type QueueName =
	| "chesscom"
	| "derive"
	| "focus-weekly"
	| "cleanup"
	| "puzzles-import"
	| "reminders"
	| "repertoire-build"
	| "explorer";

/**
 * The only chess.com job: check one username for new or Backfill Games.
 * `startedBy` is who asked (005 `status.line`); a payload sent before 005
 * has none and reads as "app".
 */
export type ChesscomJob = {
	kind: "check";
	username: string;
	startedBy?: "app" | "player";
};

export interface JobPayloads {
	chesscom: ChesscomJob;
	derive: { reason: "notify" | "sweep" };
	/** No playerId: every Player due; backfillDone: fill past weeks too. */
	"focus-weekly": { playerId?: string; backfillDone?: boolean };
	/** A sweep of every Player; playerId names the deletion that asked for it. */
	cleanup: { playerId?: string };
	/** The monthly lichess import; `url` overrides PUZZLES_URL. */
	"puzzles-import": { url?: string };
	/** Each minute: every Player whose reminder time has come. */
	reminders: Record<string, never>;
	/**
	 * Build one Player's Repertoire (spec 003). No playerId: one send per
	 * Player whose Backfill is done (the weekly run). `sweep` is derive's
	 * build of a Player with no Repertoire, at most one a day; it builds
	 * only if the Player still has none when it runs.
	 */
	"repertoire-build": {
		playerId?: string;
		reason: "backfill" | "weekly" | "edit" | "needs" | "sweep";
	};
	/** One lichess explorer answer, for the Player whose build needs it. */
	explorer: { positionKey: string; band: Band; playerId: string };
}

export type Send = <Q extends QueueName>(
	queue: Q,
	data: JobPayloads[Q],
	opts?: {
		singletonKey?: string;
		startAfter?: Date;
		/**
		 * pg-boss's throttle: at most one job per singleton key in each slot
		 * of this many seconds, counted from the epoch in UTC, whatever
		 * state that job reached (only a cancelled one frees the slot).
		 */
		singletonSeconds?: number;
	},
) => Promise<void>;

/** What a job handler gets: the database, a way to queue more jobs, a clock. */
export interface JobDeps {
	db: Db;
	send: Send;
	now: () => Date;
}

/**
 * Each queue's pg-boss settings (plan 001, "Architecture"). `stately` keeps
 * one queued and one active job per singleton key, so a burst of sends
 * collapses into one waiting run.
 */
export interface QueueSettings {
	policy: "standard" | "stately";
	/** Jobs one worker runs at once; chesscom stays at 1 (`import.serial-requests`). */
	localConcurrency: number;
	/** How long one job may run before pg-boss fails it. */
	expireInSeconds: number;
	/** 0 where the next schedule is the retry. */
	retryLimit: number;
	retryBackoff: boolean;
}

const MINUTE = 60;

export const QUEUES: { [Q in QueueName]: QueueSettings } = {
	/** One check per username at a time; scheduleChecks sends the next. */
	chesscom: {
		policy: "stately",
		localConcurrency: 1,
		expireInSeconds: 15 * MINUTE,
		retryLimit: 0,
		retryBackoff: false,
	},
	/** Woken by engine_done and swept every 30 s, so the sweep is the retry. */
	derive: {
		policy: "stately",
		localConcurrency: 1,
		expireInSeconds: 15 * MINUTE,
		retryLimit: 0,
		retryBackoff: false,
	},
	/** The hourly run, or one Player's past weeks after a Backfill: sent once, so retried. */
	"focus-weekly": {
		policy: "stately",
		localConcurrency: 1,
		expireInSeconds: 15 * MINUTE,
		retryLimit: 5,
		retryBackoff: true,
	},
	/** Account deletion must finish (`access.delete-account`). */
	cleanup: {
		policy: "stately",
		localConcurrency: 1,
		expireInSeconds: 15 * MINUTE,
		retryLimit: 10,
		retryBackoff: true,
	},
	/** Streams and upserts the whole lichess database: long, and retried. */
	"puzzles-import": {
		policy: "stately",
		localConcurrency: 1,
		expireInSeconds: 2 * 60 * MINUTE,
		retryLimit: 2,
		retryBackoff: true,
	},
	/** Each minute; the next minute is the retry, inside the 5-minute window. */
	reminders: {
		policy: "stately",
		localConcurrency: 1,
		expireInSeconds: MINUTE,
		retryLimit: 0,
		retryBackoff: false,
	},
	/** One build per Player at a time; sent once per trigger, so retried. */
	"repertoire-build": {
		policy: "stately",
		localConcurrency: 1,
		expireInSeconds: 15 * MINUTE,
		retryLimit: 2,
		retryBackoff: true,
	},
	/**
	 * One request at a time across all Players (`explorer.one-at-a-time`);
	 * never retried, since one attempt per run stops at the first refusal and
	 * the next build asks again.
	 */
	explorer: {
		policy: "stately",
		localConcurrency: 1,
		expireInSeconds: 5 * MINUTE,
		retryLimit: 0,
		retryBackoff: false,
	},
};

export const QUEUE_NAMES = Object.keys(QUEUES) as QueueName[];
