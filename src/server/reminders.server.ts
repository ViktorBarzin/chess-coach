/**
 * Daily reminders (plan 002, "Reminders"; contracts/push.md). Each minute
 * the `reminders` job finds the Players whose reminder time came in the
 * last 5 minutes of their own clock, rebuilds today's Session from server
 * data and, unless it is finished, sends one push to each of their devices.
 * A `reminder_sent (player, day)` row inserted before sending makes it once
 * per local day; a minute the job missed is caught up inside the window.
 */
import { getLogger } from "@viktorbarzin/log";
import { and, eq, inArray } from "drizzle-orm";

import { app } from "#/app.config";
import { buildSession, localDay, sessionInput } from "#/domain/session";
import { addDays, wallClock, wallDate } from "#/domain/time-zone";
import { pushSubscription, reminderSent } from "#/server/db/schema.server";
import type { Db } from "#/server/db.server";
import { trainingView } from "#/server/drills.server";
import { vapidSettings } from "#/server/env.server";
import type { JobDeps } from "#/server/jobs/queues.server";
import { appendSetting, currentSettings } from "#/server/log.server";
import { reminderPushes, reminderSendDelay } from "#/server/metrics.server";
import { isGone, type PushSender, webPushSender } from "#/server/push.server";

const log = getLogger("chess-coach.reminders");

/** `reminder.daily`: sent within 5 minutes of the chosen time. */
export const REMINDER_WINDOW_SECONDS = 300;

/**
 * Logged once when the jobs pod starts: without VAPID keys no reminder can
 * be sent. The infra deploy requires the keys, so this is a local run.
 */
export function logRemindersAtStart(): void {
	if (vapidSettings() === null) log.info("reminders off: no VAPID keys");
}

/** The `reminders` job, each minute. */
export async function runReminders(deps: JobDeps): Promise<void> {
	const vapid = vapidSettings();
	await runRemindersWith(deps, vapid === null ? null : webPushSender(vapid));
}

/** Warned once per process: a due reminder found no VAPID keys. */
let warnedNoKeys = false;

/**
 * `sender` is null when the pod has no VAPID keys: each push a due reminder
 * would send is counted as `no_keys`, and the day is not marked sent.
 */
export async function runRemindersWith(
	deps: JobDeps,
	sender: PushSender | null,
): Promise<void> {
	const { db } = deps;
	const now = deps.now();
	const subscribed = await db
		.selectDistinct({ playerId: pushSubscription.playerId })
		.from(pushSubscription);
	for (const { playerId } of subscribed) {
		try {
			await remindPlayer(db, playerId, now, sender);
		} catch (err) {
			log.exception("reminder failed", err, { player_id: playerId });
		}
	}
}

async function remindPlayer(
	db: Db,
	playerId: string,
	now: Date,
	sender: PushSender | null,
): Promise<void> {
	const settings = await currentSettings(db, playerId);
	if (settings.reminderTime === null) return;
	const due = reminderDue(now, settings.timeZone, settings.reminderTime);
	if (due === null) return;
	const [already] = await db
		.select({ day: reminderSent.day })
		.from(reminderSent)
		.where(
			and(eq(reminderSent.playerId, playerId), eq(reminderSent.day, due.day)),
		);
	if (already) return;

	const view = await trainingView(db, playerId, now);
	const plan = buildSession(
		sessionInput(view, localDay(now, view.timeZone), {
			seed: playerId,
			more: 0,
		}),
	);
	const left = plan.items.filter((item) => !item.answered).length;
	// `reminder.skip-done`: no row, so a Session that grows again inside the
	// window still gets its reminder.
	if (left === 0) return;

	if (sender === null) {
		const subs = await db
			.select({ endpoint: pushSubscription.endpoint })
			.from(pushSubscription)
			.where(eq(pushSubscription.playerId, playerId));
		reminderPushes.inc({ outcome: "no_keys" }, subs.length);
		if (!warnedNoKeys) {
			warnedNoKeys = true;
			log.warning("reminder due but no VAPID keys: none sent", {
				player_id: playerId,
			});
		}
		return;
	}

	const claimed = await db
		.insert(reminderSent)
		.values({ playerId, day: due.day, sentAt: now })
		.onConflictDoNothing()
		.returning({ day: reminderSent.day });
	if (claimed.length === 0) return;

	const payload = JSON.stringify({
		title: app.displayName,
		body: `${left} ${left === 1 ? "Drill" : "Drills"} due`,
		url: "/session",
	});
	const subs = await db
		.select()
		.from(pushSubscription)
		.where(eq(pushSubscription.playerId, playerId));
	const gone: string[] = [];
	let delivered = false;
	for (const sub of subs) {
		const target = {
			endpoint: sub.endpoint,
			keys: { p256dh: sub.p256dh, auth: sub.auth },
		};
		try {
			const { status } = await sender.send(target, payload);
			if (status >= 200 && status <= 299) {
				delivered = true;
				reminderPushes.inc({ outcome: "sent" });
			} else if (isGone(status)) {
				gone.push(sub.endpoint);
				reminderPushes.inc({ outcome: "gone" });
			} else {
				reminderPushes.inc({ outcome: "refused" });
				log.warning("push service refused a reminder", {
					player_id: playerId,
					"http.response.status_code": status,
				});
			}
		} catch (err) {
			reminderPushes.inc({ outcome: "unreachable" });
			log.warning("push service unreachable", {
				player_id: playerId,
				"error.message": err instanceof Error ? err.message : String(err),
			});
		}
	}
	// `outcome.reminder-on-time` counts only reminders a push service took.
	if (delivered) reminderSendDelay.observe(due.delaySeconds);
	if (gone.length > 0) await dropSubscriptions(db, playerId, gone, now);
}

/**
 * `reminder.off`: drop the subscriptions the push service called dead, and
 * turn reminders off when the Player has none left, so the settings page
 * shows them off. Game notifications (005) drop theirs the same way.
 */
export async function dropSubscriptions(
	db: Db,
	playerId: string,
	endpoints: string[],
	now: Date,
): Promise<void> {
	await db.transaction(async (tx) => {
		await tx
			.delete(pushSubscription)
			.where(
				and(
					eq(pushSubscription.playerId, playerId),
					inArray(pushSubscription.endpoint, endpoints),
				),
			);
		const [left] = await tx
			.select({ endpoint: pushSubscription.endpoint })
			.from(pushSubscription)
			.where(eq(pushSubscription.playerId, playerId))
			.limit(1);
		if (left) return;
		await appendSetting(tx, playerId, {
			id: crypto.randomUUID(),
			key: "reminder_time",
			value: null,
			madeAt: now,
			deviceId: "server",
		});
	});
}

export interface SubscribeInput {
	endpoint: string;
	keys: { p256dh: string; auth: string };
	/** HH:MM in the Player's time zone. */
	time: string;
	/** The setting entry's stamp, made on the device (ADR 0002). */
	id: string;
	madeAt: Date;
	deviceId: string;
}

/**
 * Turn reminders on (`reminder.opt-in`) or move their time: keep this
 * device's subscription for the Player and log the time. An endpoint that
 * another Player's sign-in left on this browser moves to this Player.
 */
export async function subscribeReminders(
	db: Db,
	playerId: string,
	input: SubscribeInput,
): Promise<void> {
	await db.transaction(async (tx) => {
		const row = {
			endpoint: input.endpoint,
			playerId,
			p256dh: input.keys.p256dh,
			auth: input.keys.auth,
		};
		await tx
			.insert(pushSubscription)
			.values(row)
			.onConflictDoUpdate({ target: pushSubscription.endpoint, set: row });
		await appendSetting(tx, playerId, {
			id: input.id,
			key: "reminder_time",
			value: input.time,
			madeAt: input.madeAt,
			deviceId: input.deviceId,
		});
	});
}

export interface UnsubscribeInput {
	/** This device's subscription; null when it has none. */
	endpoint: string | null;
	id: string;
	madeAt: Date;
	deviceId: string;
}

/** `reminder.off`: drop this device's subscription and turn reminders off. */
export async function unsubscribeReminders(
	db: Db,
	playerId: string,
	input: UnsubscribeInput,
): Promise<void> {
	await db.transaction(async (tx) => {
		if (input.endpoint !== null)
			await tx
				.delete(pushSubscription)
				.where(
					and(
						eq(pushSubscription.playerId, playerId),
						eq(pushSubscription.endpoint, input.endpoint),
					),
				);
		await appendSetting(tx, playerId, {
			id: input.id,
			key: "reminder_time",
			value: null,
			madeAt: input.madeAt,
			deviceId: input.deviceId,
		});
	});
}

/**
 * When `now` is less than 5 minutes after `time` (HH:MM) on the Player's
 * wall clock in `timeZone`: the local date the reminder is for and how many
 * seconds late it is. A window that crosses midnight belongs to the day it
 * started on. A time that a daylight saving jump skips has no window that
 * day.
 */
export function reminderDue(
	now: Date,
	timeZone: string,
	time: string,
): { day: string; delaySeconds: number } | null {
	const wall = wallClock(now.getTime(), timeZone);
	const today = wallDate(wall);
	const [h = 0, m = 0] = time.split(":").map(Number);
	const nowSeconds = wall.hour * 3600 + wall.minute * 60 + wall.second;
	let delay = nowSeconds - (h * 3600 + m * 60);
	let day = today;
	if (delay < 0) {
		delay += 86_400;
		day = addDays(today, -1);
	}
	if (delay >= REMINDER_WINDOW_SECONDS) return null;
	return { day, delaySeconds: delay };
}
