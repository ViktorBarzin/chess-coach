/**
 * Server functions for training (spec 002). Each one checks the caller with
 * `requireMember` and reads or writes only that Player's rows, keyed by the
 * OIDC `sub` (`access.own-data`), as coach.functions.ts does.
 */
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";

import type { MistakeDrillView, TrainingView } from "#/lib/views";
import { answerPayloadSchema, appendAnswer } from "./answers.server";
import { requireMember } from "./auth.server";
import { pool } from "./db.server";
import { mistakeDrillViews, trainingView } from "./drills.server";
import { appendSetting } from "./log.server";

/** The caller's Player id: the OIDC `sub`; the dev user (no sub) by name. */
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

/** Everything the device builds and plays today's Session from. */
export const getTraining = createServerFn({ method: "GET" }).handler(
	async (): Promise<TrainingView> =>
		trainingView(pool.getDb(), await playerId(), new Date()),
);

/** The boards of up to 50 of the Player's Mistake Drills (`drill.mistake-board`). */
export const getMistakeDrills = createServerFn({ method: "GET" })
	.validator(
		z.object({
			ids: z
				.array(z.string().regex(/^m:[^:]+:\d+$/, "not a Mistake Drill id"))
				.max(50),
		}),
	)
	.handler(
		async ({ data }): Promise<MistakeDrillView[]> =>
			mistakeDrillViews(pool.getDb(), await playerId(), data.ids),
	);

/**
 * Record one Answer (`answer.records`); a resend of the same id stores
 * nothing.
 */
export const submitAnswer = createServerFn({ method: "POST" })
	.validator(z.object({ ...entryStamp, payload: answerPayloadSchema }))
	.handler(
		async ({ data }): Promise<{ stored: boolean }> =>
			appendAnswer(pool.getDb(), await playerId(), {
				id: data.id,
				madeAt: new Date(data.madeAt),
				deviceId: data.deviceId,
				payload: data.payload,
			}),
	);

/** Set the daily new limit (`schedule.new-limit`). */
export const setNewLimit = createServerFn({ method: "POST" })
	.validator(z.object({ ...entryStamp, value: z.int().min(1).max(50) }))
	.handler(async ({ data }): Promise<void> => {
		await appendSetting(pool.getDb(), await playerId(), {
			id: data.id,
			key: "new_limit",
			value: data.value,
			madeAt: new Date(data.madeAt),
			deviceId: data.deviceId,
		});
	});
