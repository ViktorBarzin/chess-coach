import { createFileRoute } from "@tanstack/react-router";
import { readQuery } from "@viktorbarzin/runtime";

import { pullQuerySchema } from "#/lib/sync-types";
import { appAuth } from "#/server/auth.server";
import { pool } from "#/server/db.server";
import { pullPage } from "#/server/sync.server";

/** One page of what changed for the Player since the device's watermark (contracts/sync-api.md). */
export const Route = createFileRoute("/api/sync/pull")({
	server: {
		handlers: {
			GET: ({ request }) =>
				appAuth.handleApi(request, async (user) => {
					const q = readQuery(request, pullQuerySchema);
					return Response.json(
						await pullPage(pool.getDb(), user.sub ?? user.username, q),
						{ headers: { "cache-control": "no-store" } },
					);
				}),
		},
	},
});
