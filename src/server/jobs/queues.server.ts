/**
 * The pg-boss queues and their payloads, shared by every module that sends
 * or handles a job. The pipeline owner may add queue options here but keeps
 * these names and shapes.
 */
import type { Db } from "#/server/db.server";

export type QueueName = "chesscom" | "derive" | "focus-weekly" | "cleanup";

/** The only chess.com job: check one username for new or Backfill Games. */
export type ChesscomJob = { kind: "check"; username: string };

export interface JobPayloads {
	chesscom: ChesscomJob;
	derive: { reason: "notify" | "sweep" };
	/** No playerId: every Player due; backfillDone: fill past weeks too. */
	"focus-weekly": { playerId?: string; backfillDone?: boolean };
	cleanup: { playerId: string };
}

export type Send = <Q extends QueueName>(
	queue: Q,
	data: JobPayloads[Q],
	opts?: { singletonKey?: string; startAfter?: Date },
) => Promise<void>;

/** What a job handler gets: the database, a way to queue more jobs, a clock. */
export interface JobDeps {
	db: Db;
	send: Send;
	now: () => Date;
}
