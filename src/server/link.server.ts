/**
 * The Linked Account (spec 001 `link.*`): link a chess.com username after
 * checking it exists, switch to another one, or switch back to one linked
 * before. Switching deletes nothing: the old row turns inactive, keeps its
 * player_game rows and stops importing (`link.switch-keeps-work`); linking
 * it again brings them back and imports only Games after its last check
 * (`link.switch-back`).
 */
import { and, eq, ne } from "drizzle-orm";

import { queryKeys } from "#/lib/query-keys";
import type { LinkResultView } from "#/lib/views";
import { ChesscomBusy, createChesscomClient } from "#/server/chesscom.server";
import { linkedAccount, player } from "#/server/db/schema.server";
import type { Db } from "#/server/db.server";
import type { Send } from "#/server/jobs/queues.server";
import { realtime } from "#/server/realtime.server";

/** chess.com usernames: 3 to 25 letters, digits, `_` or `-`. */
const USERNAME = /^[A-Za-z0-9_-]{3,25}$/;

export async function linkAccount(
	db: Db,
	send: Send,
	playerId: string,
	rawUsername: string,
	now: Date,
): Promise<LinkResultView> {
	const trimmed = rawUsername.trim();
	if (!USERNAME.test(trimmed)) return { kind: "invalid" };
	const username = trimmed.toLowerCase();

	let found: "exists" | "not_found";
	try {
		found = await createChesscomClient(db).checkUsername(username);
	} catch (error) {
		if (error instanceof ChesscomBusy)
			return { kind: "chesscom_busy", retryAt: error.retryAt.toISOString() };
		throw error;
	}
	if (found === "not_found") return { kind: "not_found", username };

	const resumed = await db.transaction(async (tx) => {
		await tx
			.insert(player)
			.values({ id: playerId, createdAt: now, lastSeenAt: now })
			.onConflictDoNothing();
		// Serialise links of one Player: two at once would each set the
		// other's row aside, then both make their own active
		// (`link.one-account`).
		await tx
			.select({ id: player.id })
			.from(player)
			.where(eq(player.id, playerId))
			.for("update");
		await tx
			.update(linkedAccount)
			.set({ active: false, setAsideAt: now })
			.where(
				and(
					eq(linkedAccount.playerId, playerId),
					eq(linkedAccount.active, true),
					ne(linkedAccount.username, username),
				),
			);
		const back = await tx
			.update(linkedAccount)
			.set({ active: true, setAsideAt: null })
			.where(
				and(
					eq(linkedAccount.playerId, playerId),
					eq(linkedAccount.username, username),
				),
			)
			.returning({ username: linkedAccount.username });
		// The Session trains only the active account's Drills: tell open
		// tabs to drop the old account's and bring back a relinked one's.
		await realtime.publishInTx(tx, playerId, {
			type: "invalidate",
			keys: [queryKeys.training],
			source: null,
		});
		if (back.length > 0) return true;
		await tx.insert(linkedAccount).values({
			playerId,
			username,
			active: true,
			linkedAt: now,
			backfillState: "running",
		});
		return false;
	});

	await send(
		"chesscom",
		{ kind: "check", username },
		{ singletonKey: username },
	);
	// Rebuild the weekly history from the account now active: a switch back
	// shows its weeks again at once, a new account's arrive when its Backfill
	// ends and derive sends the same job.
	await send("focus-weekly", { playerId, backfillDone: true });
	return { kind: "linked", username, resumed };
}
