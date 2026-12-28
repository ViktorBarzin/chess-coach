/**
 * Server functions of the reminders panel on /settings (contracts/push.md).
 * Each checks the caller with `requireMember` and touches only that
 * Player's subscriptions and settings (`access.own-data`).
 */
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";

import { requireMember } from "./auth.server";
import { pool } from "./db.server";
import { vapidPublicKey } from "./env.server";
import { currentSettings } from "./log.server";
import {
	subscribeReminders as subscribe,
	unsubscribeReminders as unsubscribe,
} from "./reminders.server";

async function playerId(): Promise<string> {
	const user = await requireMember(getRequest());
	return user.sub ?? user.username;
}

/** A log entry's stamp, made on the device (ADR 0002). */
const entryStamp = {
	id: z.uuid(),
	madeAt: z.iso.datetime({ offset: true }),
	deviceId: z.string().min(1).max(64),
};

const endpoint = z.url({ protocol: /^https$/ }).max(2048);

export interface RemindersView {
	/** The VAPID key to subscribe with; null when the server sends none. */
	publicKey: string | null;
	/** The reminder time, HH:MM; null when reminders are off. */
	time: string | null;
}

export const getReminders = createServerFn({ method: "GET" }).handler(
	async (): Promise<RemindersView> => {
		const settings = await currentSettings(pool.getDb(), await playerId());
		return { publicKey: vapidPublicKey(), time: settings.reminderTime };
	},
);

/** Turn reminders on for this device, or move their time (`reminder.opt-in`). */
export const subscribeReminders = createServerFn({ method: "POST" })
	.validator(
		z.object({
			...entryStamp,
			endpoint,
			keys: z.object({
				p256dh: z.string().min(1).max(256),
				auth: z.string().min(1).max(256),
			}),
			time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
		}),
	)
	.handler(async ({ data }): Promise<void> => {
		await subscribe(pool.getDb(), await playerId(), {
			...data,
			madeAt: new Date(data.madeAt),
		});
	});

/** Turn reminders off (`reminder.off`); endpoint null when this device has none. */
export const unsubscribeReminders = createServerFn({ method: "POST" })
	.validator(z.object({ ...entryStamp, endpoint: endpoint.nullable() }))
	.handler(async ({ data }): Promise<void> => {
		await unsubscribe(pool.getDb(), await playerId(), {
			...data,
			madeAt: new Date(data.madeAt),
		});
	});
