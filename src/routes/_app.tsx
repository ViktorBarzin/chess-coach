import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { knownPlayer } from "#/client/store";
import { AppShell, type ShellMode } from "#/components/app-shell";
import { Landing } from "#/components/landing";
import { getAccessStatus } from "#/server/access.functions";
import { getSignInLinks } from "#/server/coach.functions";

/**
 * Every page but the auth plumbing. A signed-out visitor gets the landing
 * page at `/`, with a 200 (`signup.landing`), and is sent there from any
 * other page; a person still waiting for access goes to /pending. A Player
 * gets one AppShell for the session, so its realtime stream survives
 * navigation.
 *
 * A device that a Player signed in on once keeps working without the server
 * (spec 004, `safety.offline-session`): when the access check cannot reach
 * the server, or says the sign-in expired, the AppShell renders from the
 * device's replica, with sync paused until the server is back or the Player
 * signs in again. Only signing out forgets the Player (knownPlayer).
 */
export const Route = createFileRoute("/_app")({
	loader: async ({ location }) => {
		let status: Awaited<ReturnType<typeof getAccessStatus>>;
		try {
			status = await getAccessStatus({
				data: { returnTo: location.pathname },
			});
		} catch (error) {
			// No connection, or no server: the replica stands in for it.
			if (hasKnownPlayer()) return fromReplica("offline");
			throw error;
		}
		if (!status.signedIn) {
			if (hasKnownPlayer()) return fromReplica("signed_out");
			if (location.pathname !== "/") throw redirect({ to: "/" });
			return {
				mode: "online" as ShellMode,
				status,
				links: await getSignInLinks(),
			};
		}
		if (!status.member) throw redirect({ to: "/pending" });
		return { mode: "online" as ShellMode, status, links: null };
	},
	component: Layout,
});

/** The loader runs on the device only: the server renders the bare shell. */
function hasKnownPlayer(): boolean {
	return typeof window !== "undefined" && knownPlayer() !== null;
}

function fromReplica(mode: ShellMode) {
	return {
		mode,
		status: { signedIn: true, member: true, realtime: false },
		links: null,
	};
}

function Layout() {
	const { mode, status, links } = Route.useLoaderData();
	if (!status.signedIn) return links ? <Landing links={links} /> : null;
	return (
		<AppShell realtime={status.realtime} mode={mode}>
			<Outlet />
		</AppShell>
	);
}
