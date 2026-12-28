import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { AppShell } from "#/components/app-shell";
import { Landing } from "#/components/landing";
import { getAccessStatus } from "#/server/access.functions";
import { getSignInLinks } from "#/server/coach.functions";

/**
 * Every page but the auth plumbing. A signed-out visitor gets the landing
 * page at `/`, with a 200 (`signup.landing`), and is sent there from any
 * other page; a person still waiting for access goes to /pending. A Player
 * gets one AppShell for the session, so its realtime stream survives
 * navigation.
 */
export const Route = createFileRoute("/_app")({
	loader: async ({ location }) => {
		const status = await getAccessStatus({
			data: { returnTo: location.pathname },
		});
		if (!status.signedIn) {
			if (location.pathname !== "/") throw redirect({ to: "/" });
			return { status, links: await getSignInLinks() };
		}
		if (!status.member) throw redirect({ to: "/pending" });
		return { status, links: null };
	},
	component: Layout,
});

function Layout() {
	const { status, links } = Route.useLoaderData();
	if (!status.signedIn) return links ? <Landing links={links} /> : null;
	return (
		<AppShell realtime={status.realtime}>
			<Outlet />
		</AppShell>
	);
}
