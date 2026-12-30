import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { Page } from "#/components/app-shell";
import { RepertoireView } from "#/components/repertoire/repertoire-view";
import { positionKey, START_KEY } from "#/domain/position-key";

/** A key that is not a whole, canonical position key (a link cut short) is dropped, so the page opens at START_KEY instead of crashing the board. */
function isPositionKey(key: string): boolean {
	try {
		return positionKey(key) === key;
	} catch {
		return false;
	}
}

/**
 * The Player's Repertoire (spec 003), path /repertoire: one tree per
 * colour, the position stats and the edit sheet. `colour` and `key` name
 * the position open; without them, White's first move. The effective trees
 * are derived on the device from the base trees and the edits.
 */
const search = z.object({
	colour: z.enum(["white", "black"]).optional(),
	key: z
		.string()
		.optional()
		.transform((key) => (key && isPositionKey(key) ? key : undefined))
		.optional(),
});

export const Route = createFileRoute("/_app/repertoire")({
	validateSearch: (raw: Record<string, unknown>) => search.parse(raw),
	component: RepertoirePage,
});

function RepertoirePage() {
	const { colour, key } = Route.useSearch();
	return (
		<Page title="Repertoire" needsAccount scroll={false}>
			<RepertoireView
				colour={colour ?? "white"}
				positionKey={key ?? START_KEY}
			/>
		</Page>
	);
}
