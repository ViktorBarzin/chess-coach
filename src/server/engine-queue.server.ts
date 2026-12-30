/**
 * The TypeScript side of the engine queue (contract/README.md): queueing
 * `game`, `moves`, `position` and `combination` jobs for the Python worker. The helpers run inside the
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
 * Game was a new Game (priority 0), 2 when it was a Backfill Game, so the
 * Mistake checks share the Player's Backfill turns and run before their next
 * Game (`queue.mistakes-before-next-game`). Target
 * `<gameId>:<ply>`. A target that already ran, is running or failed gets no
 * second job.
 */
export async function enqueueMovesAnalysis(
	tx: Db | Tx,
	job: { gameId: string; ply: number; playerId: string; priority: 1 | 2 },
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
 * (`engine_job` kind `position`, target the position key, priority 4), for
 * an explorer reply's answer or a Player's edit (`repertoire.reply-answer`).
 * A position already in `repertoire_eval`, or whose job ran or failed, gets
 * no job: like a `moves` job, a failed one is not retried.
 */
export async function enqueuePositionEval(
	tx: Db | Tx,
	positionKey: PositionKey,
	playerId: string,
): Promise<void> {
	const [known] = (await tx.execute(sql`
		select 1 as one from repertoire_eval where position_key = ${positionKey}
	`)) as unknown as { one: number }[];
	if (known) return;
	await insertJob(tx, "position", positionKey, playerId, 4, true);
}

/**
 * Queue the Combination check of a ready Mistake (001
 * `analysis.combination-checks`), target `<gameId>:<ply>`: priority 1 for a
 * Mistake of a new Game, right after its `moves` jobs; 5 for every other
 * Mistake, Backfill and backlog ones, which run only when no other class has
 * work (`queue.combination-after-backfill`, `queue.combination-backlog`).
 * No job when the `combination` row exists or a job for the target ran,
 * runs or failed: a failed check is not queued again. A queued one keeps the
 * lower priority.
 */
export async function enqueueCombinationCheck(
	tx: Db | Tx,
	job: {
		gameId: string;
		ply: number;
		playerId: string | null;
		priority: 1 | 5;
	},
): Promise<void> {
	const [known] = (await tx.execute(sql`
		select 1 as one from combination
		where game_id = ${job.gameId} and ply = ${job.ply}
	`)) as unknown as { one: number }[];
	if (known) return;
	await insertJob(
		tx,
		"combination",
		`${job.gameId}:${job.ply}`,
		job.playerId,
		job.priority,
		true,
	);
}

/** `once`: no job when one for this target already left the queue. */
async function insertJob(
	tx: Db | Tx,
	kind: "game" | "moves" | "position" | "combination",
	target: string,
	playerId: string | null,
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
