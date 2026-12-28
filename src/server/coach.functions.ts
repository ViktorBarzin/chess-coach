/**
 * Server functions for chess-coach's pages. Each one checks the caller with
 * `requireMember` and reads or writes only that Player's rows, keyed by the
 * OIDC `sub` (`access.own-data`). The page code never sees a Player id it
 * could change: the id comes from the session, not from the input.
 */
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";

import { CANDIDATES, type Candidate } from "#/domain/types";
import type {
	BackfillView,
	FocusView,
	LinkResultView,
	MeView,
	MistakeView,
	ProgressView,
	WeaknessView,
} from "#/lib/views";
import { deleteAccount as queueAccountDeletion } from "./account.server";
import { appAuth, requireMember } from "./auth.server";
import { backfillProgress } from "./backfill.server";
import { pool } from "./db.server";
import { focusView } from "./focus.server";
import { maybeCheckOnOpen } from "./import.server";
import type { JobDeps } from "./jobs/queues.server";
import { getSend } from "./jobs/send.server";
import { linkAccount as link } from "./link.server";
import { appendSetting, hasSetting, isTimeZone } from "./log.server";
import { ensurePlayer, meView } from "./player.server";
import { progressView } from "./progress.server";
import { mistakesForArea, weaknessView } from "./weakness.server";

/** The caller's Player id: the OIDC `sub`; the dev user (no sub) by name. */
async function playerId(): Promise<string> {
	const user = await requireMember(getRequest());
	return user.sub ?? user.username;
}

function deps(): JobDeps {
	return { db: pool.getDb(), send: getSend(), now: () => new Date() };
}

const candidate = z.enum(CANDIDATES as [Candidate, ...Candidate[]]);

/** A log entry's stamp, made on the device (ADR 0002). */
const entryStamp = {
	id: z.uuid(),
	madeAt: z.iso.datetime({ offset: true }),
	deviceId: z.string().min(1).max(64),
};

/** Sign-in links for the landing page: the popup's, and the full page's fallback. */
export const getSignInLinks = createServerFn({ method: "GET" }).handler(
	(): { popup: string; page: string } => ({
		popup: appAuth.signInUrl("/signed-in"),
		page: appAuth.signInUrl("/"),
	}),
);

/**
 * Opening the app: create the Player on first sign-in (`signup.open`), stamp
 * the visit, start a check for new Games when the last is older than 5
 * minutes (`import.active-cadence`), and keep the browser's time zone when
 * none is set yet (`focus.weekly-pick` needs it).
 */
export const openApp = createServerFn({ method: "POST" })
	.validator(z.object({ timeZone: z.string().min(1).max(64) }))
	.handler(async ({ data }): Promise<MeView> => {
		const id = await playerId();
		const { db, send, now } = deps();
		await ensurePlayer(db, id, now());
		if (!(await hasSetting(db, id, "time_zone")) && isTimeZone(data.timeZone))
			await appendSetting(db, id, {
				id: crypto.randomUUID(),
				key: "time_zone",
				value: data.timeZone,
				madeAt: now(),
				deviceId: "server",
			});
		await maybeCheckOnOpen(db, send, id, now());
		return meView(db, id);
	});

/** Link, switch to, or switch back to a chess.com username (`link.*`). */
export const linkAccount = createServerFn({ method: "POST" })
	.validator(z.object({ username: z.string().trim().min(1).max(64) }))
	.handler(async ({ data }): Promise<LinkResultView> => {
		const id = await playerId();
		const { db, send, now } = deps();
		return link(db, send, id, data.username, now());
	});

export const getBackfill = createServerFn({ method: "GET" }).handler(
	async (): Promise<BackfillView> =>
		backfillProgress(pool.getDb(), await playerId(), new Date()),
);

export const getWeakness = createServerFn({ method: "GET" }).handler(
	async (): Promise<WeaknessView> =>
		weaknessView(pool.getDb(), await playerId()),
);

/** The Mistakes behind one Weakness Area (`weakness.visible`). */
export const getMistakes = createServerFn({ method: "GET" })
	.validator(z.object({ area: candidate }))
	.handler(
		async ({ data }): Promise<MistakeView[]> =>
			mistakesForArea(pool.getDb(), await playerId(), data.area),
	);

export const getFocus = createServerFn({ method: "GET" }).handler(
	async (): Promise<FocusView> =>
		focusView(pool.getDb(), await playerId(), new Date()),
);

/** Pick a candidate as the Focus, or null for automatic (`focus.override`). */
export const setFocusOverride = createServerFn({ method: "POST" })
	.validator(z.object({ ...entryStamp, candidate: candidate.nullable() }))
	.handler(async ({ data }) => {
		await appendSetting(pool.getDb(), await playerId(), {
			id: data.id,
			key: "focus_override",
			value: data.candidate,
			madeAt: new Date(data.madeAt),
			deviceId: data.deviceId,
		});
		return { ok: true as const };
	});

export const getProgress = createServerFn({ method: "GET" }).handler(
	async (): Promise<ProgressView> =>
		progressView(pool.getDb(), await playerId()),
);

/** Set or clear (null) the target rating of one time class (`progress.target-rating`). */
export const setTargetRating = createServerFn({ method: "POST" })
	.validator(
		z.object({
			...entryStamp,
			timeClass: z.enum(["blitz", "rapid"]),
			rating: z.int().min(100).max(3500).nullable(),
		}),
	)
	.handler(async ({ data }) => {
		await appendSetting(pool.getDb(), await playerId(), {
			id: data.id,
			key: `target_rating.${data.timeClass}`,
			value: data.rating,
			madeAt: new Date(data.madeAt),
			deviceId: data.deviceId,
		});
		return { ok: true as const };
	});

/** Delete the Player and everything chess-coach holds about them (`access.delete-account`). */
export const deleteAccount = createServerFn({ method: "POST" }).handler(
	async (): Promise<{ signOutUrl: string | null }> => {
		const id = await playerId();
		const { db, send } = deps();
		await queueAccountDeletion(db, send, id);
		return { signOutUrl: appAuth.signOutUrl("/") };
	},
);

/** Save the Player's time zone (`focus.weekly-pick` counts weeks in it). */
export const setTimeZone = createServerFn({ method: "POST" })
	.validator(z.object({ ...entryStamp, timeZone: z.string().min(1).max(64) }))
	.handler(async ({ data }) => {
		await appendSetting(pool.getDb(), await playerId(), {
			id: data.id,
			key: "time_zone",
			value: data.timeZone,
			madeAt: new Date(data.madeAt),
			deviceId: data.deviceId,
		});
		return { ok: true as const };
	});
