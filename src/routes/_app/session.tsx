import { createFileRoute } from "@tanstack/react-router";

import { Page } from "#/components/app-shell";
import { SessionView } from "#/components/session/session-view";

/**
 * Today's Session (plan 002, "Session"), path /session. The plan is built
 * on the device from the Player's Drills and Answers; nothing about it is
 * stored.
 */
export const Route = createFileRoute("/_app/session")({
	component: SessionPage,
});

function SessionPage() {
	return (
		<Page title="Today's Session" needsAccount>
			<SessionView />
		</Page>
	);
}
