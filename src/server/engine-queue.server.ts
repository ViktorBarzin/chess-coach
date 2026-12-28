/**
 * The TypeScript side of the engine queue (contract/README.md): queueing
 * `game` and `moves` jobs for the Python worker. Both helpers run inside the
 * caller's transaction when given one, so a job exists only if the write
 * that caused it commits.
 *
 * At most one job per `(kind, target)` is queued, by the partial unique
 * index on `status = 'queued'`; queueing it again keeps the lower (more
 * urgent) priority, so a Backfill Game that turns out to be a new Game of an
 * active Player moves up (`queue.new-games-first`).
 */
import { sql } from "drizzle-orm";

import type { PositionKey } from "#/domain/repertoire-types";
import type { Db, Tx } from "#/server/db.server";

/**
 * Queue a Game for Analysis: 0 for a new Game of an active Player, 2 for a
 * Backfill Game or any other Game (`queue.new-games-first`). A Game whose Analysis is running or failed is left alone.
 * A Game already analysed gets no new job, but its `derived_at` is cleared
 * so `derive` runs again and finds the Mistakes of a side linked since
 * (`mistake.only-own-moves`, `import.one-copy`); derive's upserts make the
 * rerun change nothing else.
 */
export async function enqueueGameAnalysis(
	tx: Db | Tx,
	job: { gameId: string; playerId: string; priority: 0 | 2 },
): Promise<void> {
	await tx.execute(sql`
		insert into analysis (game_id, state) values (${job.gameId}, 'queued')
		on conflict (game_id) do nothing
	`);
	const [row] = (await tx.execute(sql`
		select state from analysis where game_id = ${job.gameId} for update
	`)) as unknown as { state: string }[];
	if (row?.state === "done") {
		await tx.execute(sql`
			update analysis set derived_at = null
			where game_id = ${job.gameId} and derived_at is not null
		`);
		return;
	}
	if (row?.state !== "queued") return;
	await insertJob(tx, "game", job.gameId, job.playerId, job.priority, false);
}

/**
 * Queue every legal move of a Mistake position for evaluation: 1 when the
 * Game was a new Game (priority 0), 3 when it was a Backfill Game. Target
 * `<gameId>:<ply>`. A target that already ran, is running or failed gets no
 * second job.
 */
export async function enqueueMovesAnalysis(
	tx: Db | Tx,
	job: { gameId: string; ply: number; playerId: string; priority: 1 | 3 },
): Promise<void> {
	await insertJob(
		tx,
		"moves",
		`${job.gameId}:${job.ply}`,
		job.playerId,
		job.priority,
		true,
	);
}

/**
 * Queue an engine evaluation of a Repertoire position no Game reached
 * (`engine_job` kind `position`, priority 4). A stub until the
 * explorer-engine owner builds it: a harmless no-op.
 */
export async function enqueuePositionEval(
	_tx: Db | Tx,
	_positionKey: PositionKey,
	_playerId: string,
): Promise<void> {}

/** `once`: no job when one for this target already left the queue. */
async function insertJob(
	tx: Db | Tx,
	kind: "game" | "moves",
	target: string,
	playerId: string,
	priority: number,
	once: boolean,
): Promise<void> {
	await tx.execute(sql`
		insert into engine_job (kind, target, player_id, priority)
		select ${kind}, ${target}, ${playerId}, ${priority}
		where not ${once} or not exists (
			select 1 from engine_job
			where kind = ${kind} and target = ${target} and status <> 'queued'
		)
		on conflict (kind, target) where status = 'queued'
		do update set priority = least(engine_job.priority, excluded.priority)
	`);
}
