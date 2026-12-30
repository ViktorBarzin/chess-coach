/**
 * Server functions of the home page's "Check for new Games" button and its
 * status line (spec 005, contracts/games-functions.md). Each checks the
 * caller with `requireMember` and touches only that Player's Linked Account
 * (`access.own-data`). The Game list and Game Reports come from the device
 * replica, not from here.
 */
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";

import type { CheckNowResult, CheckStatusView } from "#/lib/views";
import { requireMember } from "./auth.server";
import { pool } from "./db.server";
import { checkNowFor, checkStatusFor } from "./import-check.server";
import { getSend } from "./jobs/send.server";

async function playerId(): Promise<string> {
	const user = await requireMember(getRequest());
	return user.sub ?? user.username;
}

/** A tap on "Check for new Games" (`check.button`): queues the check, asks chess.com nothing itself. */
export const checkNow = createServerFn({ method: "POST" }).handler(
	async (): Promise<CheckNowResult> =>
		checkNowFor(pool.getDb(), getSend(), await playerId(), new Date()),
);

/** The status line and the minutes left of the Player's new Games (`status.line`, `report.eta`). */
export const getCheckStatus = createServerFn({ method: "GET" }).handler(
	async (): Promise<CheckStatusView> =>
		checkStatusFor(pool.getDb(), await playerId(), new Date()),
);
