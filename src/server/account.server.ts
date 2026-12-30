/**
 * Leaving chess-coach (`access.delete-account`, US7.1). Deletion is two
 * steps: `deleteAccount` removes everything that belongs to the Player in one
 * transaction, then the `cleanup` job removes the Games no Player links any
 * more. Games are public chess.com data shared between Players, so a Game
 * another Player links stays.
 */
import { eq, inArray, sql } from "drizzle-orm";
import {
	accessRequests,
	authAccount,
	authUser,
	memberChecks,
	player,
	syncTombstone,
} from "#/server/db/schema.server";
import type { Db } from "#/server/db.server";
import { retireGoneDrills } from "#/server/drills.server";
import type { JobDeps, JobPayloads, Send } from "#/server/jobs/queues.server";

/**
 * Delete the Player and their sign-in identity, then queue `cleanup`. The
 * `player` row cascades to linked_account, player_game, weakness_week and
 * log_entry; sync_tombstone has no foreign key (a tombstone outlives its
 * row), so its rows go by hand. Its engine jobs outlive it, because another Player may share
 * the Game: each passes to a Player who holds that Game, so it keeps its
 * place in that Player's turn (`queue.round-robin`). A job no one else holds
 * is left with a null Player, which the claim serves after every Player's
 * work, and `cleanup` drops it with its Game. Deleting the Better Auth user
 * cascades to its sessions and accounts.
 */
export async function deleteAccount(
	db: Db,
	send: Send,
	playerId: string,
): Promise<void> {
	await db.transaction(async (tx) => {
		await tx.execute(sql`
			update engine_job j set player_id = (
				select pg.player_id from player_game pg
				where pg.game_id = split_part(j.target, ':', 1)
					and pg.player_id <> ${playerId}
				order by pg.player_id
				limit 1
			)
			where j.player_id = ${playerId}
		`);
		await tx.delete(player).where(eq(player.id, playerId));
		await tx.delete(syncTombstone).where(eq(syncTombstone.playerId, playerId));
		const users = tx
			.select({ id: authAccount.userId })
			.from(authAccount)
			.where(eq(authAccount.accountId, playerId));
		await tx.delete(authUser).where(inArray(authUser.id, users));
		await tx.delete(memberChecks).where(eq(memberChecks.sub, playerId));
		await tx.delete(accessRequests).where(eq(accessRequests.sub, playerId));
	});
	await send("cleanup", { playerId });
}

/**
 * The `cleanup` job, after each deletion and daily. A Game stays while a
 * `player_game` row points at it or a Player links (active or set aside) the
 * username of either side: the import keeps every Game of a fetched month so
 * a stored month tag means the database holds that month
 * (`import.conditional-fetch`, `import.one-copy`). Any other Game goes, which
 * cascades to its Analysis, evaluations, Mistakes and flags, with its engine
 * jobs, and so do the stored months of usernames nobody links. Idempotent and
 * not tied to one Player.
 */
export async function runCleanup(
	deps: JobDeps,
	_data: JobPayloads["cleanup"],
): Promise<void> {
	await deps.db.execute(sql`
		with gone as (
			delete from game g
			where not exists (select 1 from player_game pg where pg.game_id = g.id)
				and not exists (
					select 1 from linked_account la where la.username in (g.white, g.black)
				)
			returning g.id
		),
		jobs as (
			delete from engine_job j
			where (j.kind = 'game' and j.target in (select id from gone))
				or (j.kind in ('moves', 'combination') and split_part(j.target, ':', 1) in (select id from gone))
		)
		delete from chesscom_archive a
		where not exists (select 1 from linked_account la where la.username = a.username)
	`);
	// A Mistake Drill whose Game is gone retires (data-model 002, "drill").
	await retireGoneDrills(deps.db, deps.now());
}
