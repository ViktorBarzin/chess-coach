import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { Page } from "#/components/app-shell";

/**
 * The Player's Repertoire (spec 003): one tree per colour, the position
 * stats and the edit sheet. `colour` and `key` name the position open.
 * A placeholder until the ui owner builds it.
 */
const search = z.object({
	colour: z.enum(["white", "black"]).optional(),
	key: z.string().optional(),
});

export const Route = createFileRoute("/_app/repertoire")({
	validateSearch: (raw: Record<string, unknown>) => search.parse(raw),
	component: RepertoirePage,
});

function RepertoirePage() {
	return (
		<Page title="Repertoire" needsAccount>
			<p className="text-ink-soft">The Repertoire is on its way.</p>
		</Page>
	);
}
