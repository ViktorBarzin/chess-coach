/**
 * Server functions for the Repertoire (spec 003). Each one checks the
 * caller with `requireMember` and reads or writes only that Player's rows,
 * keyed by the OIDC `sub` (`access.own-data`), as training.functions.ts does.
 */
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";

import type { RepertoireView } from "#/lib/views";
import { requireMember } from "./auth.server";
import { pool } from "./db.server";
import { getSend } from "./jobs/send.server";
import {
	appendRepertoireEdit,
	repertoireEditPayloadSchema,
	repertoireView,
} from "./repertoire.server";

/** The caller's Player id: the OIDC `sub`; the dev user (no sub) by name. */
async function playerId(): Promise<string> {
	const user = await requireMember(getRequest());
	return user.sub ?? user.username;
}

/** A log entry's stamp, made on the device (ADR 0002), as training.functions.ts has it. */
const entryStamp = {
	id: z.uuid(),
	madeAt: z.iso.datetime({ offset: true }),
	deviceId: z.string().min(1).max(64),
};

/** Both colours' base trees, the Player's edits, the Backfill state and band. */
export const getRepertoire = createServerFn({ method: "GET" }).handler(
	async (): Promise<RepertoireView> =>
		repertoireView(pool.getDb(), await playerId()),
);

/** Store one Repertoire edit (`edit.*`); a resend of the same id stores nothing. */
export const submitRepertoireEdit = createServerFn({ method: "POST" })
	.validator(z.object({ ...entryStamp, payload: repertoireEditPayloadSchema }))
	.handler(
		async ({ data }): Promise<{ stored: boolean }> =>
			appendRepertoireEdit(pool.getDb(), getSend(), await playerId(), data),
	);
