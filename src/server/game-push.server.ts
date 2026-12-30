/**
 * Game notifications (spec 005 `push.*`, contracts/push-games.md). After
 * each derive run, every Import Check whose new Games are all Analysed or
 * failed sends one push to each Player linked to its username who has a
 * subscribed device and has not turned Game notifications off. An
 * `import_check_push (check, player)` row inserted with
 * on-conflict-do-nothing before sending makes it once per check and Player,
 * across restarts (`push.once`). Failed Games count in neither number.
 */
import { getLogger } from "@viktorbarzin/log";
import { eq, sql } from "drizzle-orm";

import { app } from "#/app.config";
import { importCheckPush, pushSubscription } from "#/server/db/schema.server";
import type { Db } from "#/server/db.server";
import type { JobDeps } from "#/server/jobs/queues.server";
import { currentSettings } from "#/server/log.server";
import { isGone, type PushSender } from "#/server/push.server";
import { dropSubscriptions } from "#/server/reminders.server";

const log = getLogger("chess-coach.game-push");

/** Checks that finished longer ago than this are not looked at again. */
const SCAN_MS = 2 * 86_400_000;

/** The notification of one check for one Player. */
export interface GamePush {
	kind: "games";
	title: string;
	body: string;
	url: string;
}

/** "2 Games analysed: 3 Mistakes"; one Game opens its Game Report, several the list. */
export function gamePushPayload(
	games: { gameId: string; mistakes: number }[],
): GamePush {
	const n = games.length;
	const m = games.reduce((sum, g) => sum + g.mistakes, 0);
	const mistakes =
		m === 0 ? "no Mistakes" : `${m} ${m === 1 ? "Mistake" : "Mistakes"}`;
	return {
		kind: "games",
		title: app.displayName,
		body: `${n} ${n === 1 ? "Game" : "Games"} analysed: ${mistakes}`,
		url: n === 1 ? `/games/${games[0]?.gameId}` : "/",
	};
}

/**
 * Send the Game notifications that are due. `sender` is null when the pod
 * can send none (no VAPID keys): nothing is sent or marked. Returns the
 * number of notifications sent, one per check and Player.
 */
export async function runGamePushes(
	deps: JobDeps,
	sender: PushSender | null,
): Promise<number> {
	if (sender === null) return 0;
	const { db } = deps;
	const now = deps.now();
	const due = (await db.execute(sql`
		select c.id as check_id, la.player_id
		from import_check c
		join linked_account la on la.username = c.username and la.active
		where c.finished_at > ${new Date(now.getTime() - SCAN_MS)}
			and exists (
				select 1 from import_check_game x
				join analysis a on a.game_id = x.game_id
				where x.check_id = c.id and a.state = 'done'
			)
			and not exists (
				select 1 from import_check_game x
				left join analysis a on a.game_id = x.game_id
				where x.check_id = c.id
					and not coalesce(
						(a.state = 'done' and a.derived_at is not null) or a.state = 'failed',
						false
					)
			)
			and exists (
				select 1 from push_subscription s where s.player_id = la.player_id
			)
			and not exists (
				select 1 from import_check_push p
				where p.check_id = c.id and p.player_id = la.player_id
			)
		order by c.finished_at, la.player_id
	`)) as unknown as { check_id: string; player_id: string }[];
	let sent = 0;
	for (const { check_id, player_id } of due) {
		try {
			if (await pushCheck(db, check_id, player_id, now, sender)) sent += 1;
		} catch (err) {
			log.exception("game notification failed", err, {
				player_id,
				check_id,
			});
		}
	}
	return sent;
}

async function pushCheck(
	db: Db,
	checkId: string,
	playerId: string,
	now: Date,
	sender: PushSender,
): Promise<boolean> {
	const settings = await currentSettings(db, playerId);
	if (!settings.gameNotifications) return false;
	const games = (await db.execute(sql`
		select x.game_id,
			(select count(*) from mistake m
				where m.game_id = x.game_id and m.colour = pg.colour)::int as mistakes
		from import_check_game x
		join analysis a on a.game_id = x.game_id and a.state = 'done'
		join player_game pg on pg.game_id = x.game_id and pg.player_id = ${playerId}
		where x.check_id = ${checkId}::uuid
		order by x.game_id
	`)) as unknown as { game_id: string; mistakes: number }[];
	if (games.length === 0) return false;

	const claimed = await db
		.insert(importCheckPush)
		.values({ checkId, playerId, sentAt: now })
		.onConflictDoNothing()
		.returning({ checkId: importCheckPush.checkId });
	if (claimed.length === 0) return false;

	const payload = JSON.stringify(
		gamePushPayload(
			games.map((g) => ({ gameId: g.game_id, mistakes: Number(g.mistakes) })),
		),
	);
	const subs = await db
		.select()
		.from(pushSubscription)
		.where(eq(pushSubscription.playerId, playerId));
	const gone: string[] = [];
	for (const sub of subs) {
		const target = {
			endpoint: sub.endpoint,
			keys: { p256dh: sub.p256dh, auth: sub.auth },
		};
		try {
			const { status } = await sender.send(target, payload);
			if (isGone(status)) gone.push(sub.endpoint);
			else if (status < 200 || status > 299)
				log.warning("push service refused a Game notification", {
					player_id: playerId,
					"http.response.status_code": status,
				});
		} catch (err) {
			log.warning("push service unreachable", {
				player_id: playerId,
				"error.message": err instanceof Error ? err.message : String(err),
			});
		}
	}
	if (gone.length > 0) await dropSubscriptions(db, playerId, gone, now);
	return true;
}
