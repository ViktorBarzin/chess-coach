import {
	createFileRoute,
	isRedirect,
	Outlet,
	redirect,
	useRouter,
} from "@tanstack/react-router";

import { knownPlayer } from "#/client/store";
import { AppShell, type ShellMode } from "#/components/app-shell";
import { isNetworkFailure, isOnline } from "#/components/connection";
import { Landing } from "#/components/landing";
import { finishPendingSignOut } from "#/components/sign-out";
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
			// A sign-out made with no connection ends here, before the
			// session it left behind can show the Player's data again.
			const pending = await finishPendingSignOut(status);
			if (typeof pending === "object")
				throw redirect({ href: pending.follow, reloadDocument: true });
			if (pending === "ended") status = { ...status, signedIn: false };
			if (pending === "failed") return signOutUnfinished();
		} catch (error) {
			if (isRedirect(error)) throw error;
			// No connection, or no server: the replica stands in for it.
			if (hasKnownPlayer()) return fromReplica("offline");
			// Nobody known on this device: signing in needs the server.
			if (hasDevice() && (isNetworkFailure(error) || !isOnline()))
				return needsConnection();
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
	return hasDevice() && knownPlayer() !== null;
}

function hasDevice(): boolean {
	return typeof window !== "undefined";
}

function fromReplica(mode: ShellMode) {
	return {
		mode,
		status: { signedIn: true, member: true, realtime: false },
		links: null,
	};
}

/** A sign-out the server would not finish: show nothing of the Player. */
function signOutUnfinished() {
	return { ...needsConnection(), signOutUnfinished: true };
}

/** Nobody signed in on this device and no server to sign in with. */
function needsConnection() {
	return {
		mode: "offline" as ShellMode,
		status: { signedIn: false, member: false, realtime: false },
		links: null,
	};
}

function Layout() {
	const data = Route.useLoaderData();
	const { mode, status, links } = data;
	if (!status.signedIn)
		return links ? (
			<Landing links={links} />
		) : "signOutUnfinished" in data ? (
			<SignOutUnfinished />
		) : (
			<NeedsConnectionLanding />
		);
	return (
		<AppShell realtime={status.realtime} mode={mode}>
			<Outlet />
		</AppShell>
	);
}

function NeedsConnectionLanding() {
	const router = useRouter();
	return (
		<main
			className="mx-auto flex min-h-dvh max-w-xl flex-col gap-4 px-6 pt-14"
			data-testid="needs-connection-landing"
		>
			<h1 className="text-2xl">Needs a connection to sign in</h1>
			<p className="text-ink-soft">
				Nobody is signed in on this device. Connect to the internet, then sign
				in.
			</p>
			<button
				type="button"
				onClick={() => void router.invalidate()}
				className="h-11 self-start rounded-md border border-ink px-4 font-medium"
			>
				Try again
			</button>
		</main>
	);
}

function SignOutUnfinished() {
	const router = useRouter();
	return (
		<main
			className="mx-auto flex min-h-dvh max-w-xl flex-col gap-4 px-6 pt-14"
			data-testid="sign-out-unfinished"
		>
			<h1 className="text-2xl">Signing out did not finish</h1>
			<p className="text-ink-soft">
				The server did not end the sign-in made on this device. Nothing of it
				shows here until it does.
			</p>
			<button
				type="button"
				onClick={() => void router.invalidate()}
				className="h-11 self-start rounded-md border border-ink px-4 font-medium"
			>
				Try again
			</button>
		</main>
	);
}
