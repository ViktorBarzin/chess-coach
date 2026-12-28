/**
 * Web push to a browser's push service (contracts/push.md), with the VAPID
 * keys of `secret/chess-coach`. The reminders job sends through the
 * PushSender interface, so its tests use a fake and only this module
 * talks to a push service.
 */
import { sendNotification, setVapidDetails, WebPushError } from "web-push";

import { type VapidSettings, vapidSettings } from "#/server/env.server";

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

/** A PushSender over the `web-push` package. */
export function webPushSender(
	v: VapidSettings | null = vapidSettings(),
): PushSender {
	if (v === null) throw new Error("web push needs the VAPID settings");
	setVapidDetails(v.subject, v.publicKey, v.privateKey);
	return {
		async send(sub, payload) {
			try {
				const result = await sendNotification(sub, payload, {
					TTL: REMINDER_TTL_SECONDS,
				});
				return { status: result.statusCode };
			} catch (error) {
				if (error instanceof WebPushError) return { status: error.statusCode };
				throw error;
			}
		},
	};
}

/** Whether the push service says the subscription is gone for good. */
export function isGone(status: number): boolean {
	return status === 404 || status === 410;
}
