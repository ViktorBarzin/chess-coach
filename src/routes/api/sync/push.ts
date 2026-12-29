import { createFileRoute } from "@tanstack/react-router";
import { readJson } from "@viktorbarzin/runtime";
import { z } from "zod";

import {
	PUSH_MAX,
	type PushInvalid,
	type PushResponse,
	type PushUpgrade,
} from "#/lib/sync-types";
import { appAuth } from "#/server/auth.server";
import { pool } from "#/server/db.server";
import { pushEntries } from "#/server/sync.server";

/**
 * The device sends its unsent log entries (spec 004,
 * contracts/sync-api.md). Each entry is validated in pushEntries, so a bad
 * one is named by id in a 400 instead of failing the whole body. The CSRF
 * origin check runs first (src/start.ts).
 */
const body = z.object({ entries: z.array(z.unknown()).max(PUSH_MAX) });

export const Route = createFileRoute("/api/sync/push")({
	server: {
		handlers: {
			POST: ({ request }) =>
				appAuth.handleApi(request, async (user) => {
					const { entries } = await readJson(request, body);
					const result = await pushEntries(
						pool.getDb(),
						user.sub ?? user.username,
						entries,
					);
					switch (result.kind) {
						case "ok":
							return Response.json({
								stored: result.stored,
							} satisfies PushResponse);
						case "invalid":
							return Response.json(
								{ invalid: result.invalid } satisfies PushInvalid,
								{ status: 400 },
							);
						case "upgrade":
							return Response.json({ upgrade: true } satisfies PushUpgrade, {
								status: 409,
							});
					}
				}),
		},
	},
});
