/**
 * Web push to a browser's push service (contracts/push.md), with the VAPID
 * keys of `secret/chess-coach`. The reminders job sends through the
 * PushSender interface, so its tests use a fake and only this module
 * talks to a push service.
 */
import { appendFileSync } from "node:fs";
import { sendNotification, setVapidDetails, WebPushError } from "web-push";

import {
	pushRecordFile,
	type VapidSettings,
	vapidSettings,
} from "#/server/env.server";

/** A browser's PushSubscription, as `push_subscription` stores it. */
export interface PushTarget {
	endpoint: string;
	keys: { p256dh: string; auth: string };
}

export interface PushSender {
	/**
	 * Send one encrypted message. Resolves with the push service's HTTP
	 * status, including the 404 and 410 of a dead subscription; rejects only
	 * when no answer came back.
	 */
	send(sub: PushTarget, payload: string): Promise<{ status: number }>;
}

/**
 * How long a push service keeps a reminder for an offline device. A
 * reminder that arrives hours late is noise, and `outcome.reminder-on-time`
 * counts it as missed anyway.
 */
export const REMINDER_TTL_SECONDS = 3600;

/**
 * How long a push service keeps a Game notification (005 contracts/push-games.md):
 * an hour later the Player has likely opened the app and seen the list.
 */
export const GAME_PUSH_TTL_SECONDS = 3600;

/**
 * How long a send waits on an idle socket, connect included, before it
 * rejects. Game notifications go out inside the derive pass, so a push
 * service that never answers must not hold Mistake marking and the rest of
 * derive behind it.
 */
export const PUSH_SOCKET_TIMEOUT_MS = 10_000;

/** A PushSender over the `web-push` package; `ttl` is how long the push service keeps a message. */
export function webPushSender(
	v: VapidSettings | null = vapidSettings(),
	ttl: number = REMINDER_TTL_SECONDS,
): PushSender {
	if (v === null) throw new Error("web push needs the VAPID settings");
	setVapidDetails(v.subject, v.publicKey, v.privateKey);
	return {
		async send(sub, payload) {
			try {
				const result = await sendNotification(sub, payload, {
					TTL: ttl,
					timeout: PUSH_SOCKET_TIMEOUT_MS,
				});
				return { status: result.statusCode };
			} catch (error) {
				if (error instanceof WebPushError) return { status: error.statusCode };
				throw error;
			}
		},
	};
}

/**
 * A PushSender that appends each message to `file` as one JSON line,
 * `{endpoint, payload, at}`, and answers 201. The e2e stack's stand-in for
 * a push service (PUSH_RECORD_FILE).
 */
export function recordingPushSender(file: string): PushSender {
	return {
		async send(sub, payload) {
			const line = {
				endpoint: sub.endpoint,
				payload: JSON.parse(payload) as unknown,
				at: new Date().toISOString(),
			};
			appendFileSync(file, `${JSON.stringify(line)}\n`);
			return { status: 201 };
		},
	};
}

/**
 * The sender of Game notifications: the recording one when PUSH_RECORD_FILE
 * is set, web push when the VAPID keys are, else null (none are sent).
 */
export function gamePushSender(): PushSender | null {
	const file = pushRecordFile();
	if (file !== null) return recordingPushSender(file);
	const vapid = vapidSettings();
	return vapid === null ? null : webPushSender(vapid, GAME_PUSH_TTL_SECONDS);
}

/** Whether the push service says the subscription is gone for good. */
export function isGone(status: number): boolean {
	return status === 404 || status === 410;
}
