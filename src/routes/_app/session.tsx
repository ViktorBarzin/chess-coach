import { createFileRoute } from "@tanstack/react-router";

import { NeedsAccount, Page, useCurrentMe } from "#/components/app-shell";
import { SessionView } from "#/components/session/session-view";

/**
 * Today's Session (plan 002, "Session"), path /session. The plan is built
 * on the device from the Player's Drills and Answers; nothing about it is
 * stored. SessionView lays out the whole page body, its header included
 * (002 `layout.drill-arrangement`); a Player without a Linked Account is
 * sent to link one.
 */
export const Route = createFileRoute("/_app/session")({
	component: SessionPage,
});

function SessionPage() {
	const me = useCurrentMe();
	if (!me.account)
		return (
			<Page title="Today's Session">
				<NeedsAccount />
			</Page>
		);
	return <SessionView />;
}
