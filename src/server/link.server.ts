/**
 * The Linked Account (spec 001 `link.*`): link a chess.com username after
 * checking it exists, switch to another one, or switch back to one linked
 * before. Switching deletes nothing: the old row turns inactive, keeps its
 * player_game rows and stops importing (`link.switch-keeps-work`); linking
 * it again brings them back and imports only Games after its last check
 * (`link.switch-back`).
 */
import { and, desc, eq, ne } from "drizzle-orm";

import type { LinkedAccountView, LinkResultView } from "#/lib/views";
import { ChesscomBusy, createChesscomClient } from "#/server/chesscom.server";
import { linkedAccount, player } from "#/server/db/schema.server";
import type { Db } from "#/server/db.server";
import type { Send } from "#/server/jobs/queues.server";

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

export async function getLinkedAccount(
	db: Db,
	playerId: string,
): Promise<{
	account: LinkedAccountView | null;
	setAside: { username: string; setAsideAt: string }[];
}> {
	const rows = await db
		.select()
		.from(linkedAccount)
		.where(eq(linkedAccount.playerId, playerId))
		.orderBy(desc(linkedAccount.setAsideAt));
	const active = rows.find((r) => r.active);
	return {
		account: active
			? {
					username: active.username,
					linkedAt: active.linkedAt.toISOString(),
					lastCheckAt: active.lastCheckAt?.toISOString() ?? null,
					backfillState: active.backfillState,
				}
			: null,
		setAside: rows
			.filter((r) => !r.active)
			.map((r) => ({
				username: r.username,
				setAsideAt: (r.setAsideAt ?? r.linkedAt).toISOString(),
			})),
	};
}
