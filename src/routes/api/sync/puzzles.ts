import { createFileRoute } from "@tanstack/react-router";
import { readJson } from "@viktorbarzin/runtime";

import { puzzlesRequestSchema } from "#/lib/sync-types";
import { appAuth } from "#/server/auth.server";
import { pool } from "#/server/db.server";
import { reservePuzzles } from "#/server/sync.server";

/** Unseen puzzles to top up one candidate's reserve on the device (`mirror.puzzle-reserve`). */
export const Route = createFileRoute("/api/sync/puzzles")({
	server: {
		handlers: {
			POST: ({ request }) =>
				appAuth.handleApi(request, async (user) => {
					const r = await readJson(request, puzzlesRequestSchema);
					return Response.json(
						await reservePuzzles(pool.getDb(), user.sub ?? user.username, r),
					);
				}),
		},
	},
});
