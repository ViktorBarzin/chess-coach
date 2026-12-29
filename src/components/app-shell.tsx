import { useQueryClient } from "@tanstack/react-query";
import { Link, useRouter } from "@tanstack/react-router";
import { useRealtimeInvalidation } from "@viktorbarzin/realtime/react";
import { createContext, type ReactNode, useContext, useState } from "react";

import { app } from "#/app.config";
import { ReadyOffline } from "#/client/ready-offline";
import { puzzleRatingOf } from "#/client/replica/views";
import { SyncProvider, useSync } from "#/client/sync/runtime";
import type { MeView } from "#/lib/views";
import { getAccessStatus } from "#/server/access.functions";
import { getSignInLinks } from "#/server/coach.functions";
import {
	NeedsConnection,
	NeedsConnectionNote,
	needsServer,
} from "./connection";
import { RealtimeContext } from "./realtime-context";
import {
	LastSync,
	replicaSnapshot,
	type ShellMode,
	ShellProvider,
} from "./replica";
import { openPopup, signInWithPopup } from "./sign-in";
import { SyncStatusText } from "./sync-status";
import { useMe } from "./use-coach";

export type { ShellMode } from "./replica";

const TABS = [
	{ to: "/", label: "Home", exact: true },
	{ to: "/session", label: "Train", exact: false },
	{ to: "/repertoire", label: "Repertoire", exact: false },
	{ to: "/weakness", label: "Weakness", exact: false },
	{ to: "/focus", label: "Focus", exact: false },
	{ to: "/progress", label: "Progress", exact: false },
	{ to: "/settings", label: "Settings", exact: false },
] as const;

const MeContext = createContext<MeView | null>(null);

/** The Player, inside AppShell, which renders pages only once it is known. */
export function useCurrentMe(): MeView {
	const me = useContext(MeContext);
	if (!me) throw new Error("useCurrentMe outside AppShell");
	return me;
}

/**
 * The frame of every signed-in page, mounted once by the `_app` layout so
 * the realtime stream and the sync engine live as long as the session: the
 * name of the Linked Account, Ready Offline and the sync status, the page,
 * and a tab bar at the thumb's reach. It opens the app for the Player
 * (useMe) before the page renders, so every page can count on the Player
 * existing. `mode` says whether the server answered (`online`), did not
 * (`offline`), or answered that the sign-in is gone (`signed_out`); the last
 * two render from the device's replica (spec 004 `safety.offline-session`).
 */
export function AppShell({
	realtime,
	mode = "online",
	children,
}: {
	realtime: boolean;
	mode?: ShellMode;
	children: ReactNode;
}) {
	const queryClient = useQueryClient();
	useRealtimeInvalidation({
		queryClient,
		enabled: realtime && mode === "online",
	});
	const me = useMe(mode);
	const playerId = me.data?.playerId ?? null;
	// One tree whether the Player is known yet or not, so the frame is not
	// drawn again when they arrive.
	return (
		<SyncProvider
			playerId={playerId}
			rating={() =>
				playerId === null
					? Promise.reject(new Error("no Player yet"))
					: replicaSnapshot(playerId).then(puzzleRatingOf)
			}
		>
			<RealtimeContext.Provider value={realtime}>
				<div
					className="mx-auto flex min-h-dvh max-w-xl flex-col"
					data-testid="app-shell"
				>
					<header className="flex flex-col gap-1 px-5 pt-4">
						<div className="flex items-baseline justify-between gap-3">
							<span className="font-book text-sm font-semibold">
								{app.displayName}
							</span>
							{me.data?.account ? (
								<span
									className="truncate text-sm text-ink-soft"
									data-testid="linked-username"
								>
									{me.data.account.username}
								</span>
							) : null}
						</div>
						{playerId === null ? null : (
							<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
								<ReadyOffline />
								<SyncStatusLine mode={mode} />
							</div>
						)}
					</header>
					<main className="flex flex-1 flex-col gap-6 px-5 pt-3 pb-28">
						{/* A refetch that fails keeps the Player already shown. */}
						{me.data ? (
							<ShellProvider mode={mode} playerId={me.data.playerId}>
								<MeContext.Provider value={me.data}>
									{children}
								</MeContext.Provider>
							</ShellProvider>
						) : me.isError ? (
							<p role="alert">
								Could not open {app.displayName}. Reload to try again.
							</p>
						) : (
							<p className="text-ink-soft">Loading...</p>
						)}
					</main>
					<TabBar />
				</div>
			</RealtimeContext.Provider>
		</SyncProvider>
	);
}

/**
 * The sync status (`log.pending-count`): the engine's state, the entries
 * waiting to be sent ("3 waiting", hidden at 0), the ones the server
 * refused, and a way to sign in again when the sign-in is gone. Nothing on
 * the device is cleared while signed out (`safety.keep-unsent`).
 */
function SyncStatusLine({ mode }: { mode: ShellMode }) {
	const { status, syncNow } = useSync();
	const router = useRouter();
	const [signIn, setSignIn] = useState<
		"idle" | "waiting" | "abandoned" | "offline"
	>("idle");
	const signedOut = mode === "signed_out" || status.state === "signed_out";

	async function startSignIn() {
		setSignIn("waiting");
		try {
			const links = await needsServer(() => getSignInLinks());
			const outcome = await signInWithPopup({
				popupUrl: links.popup,
				pageUrl: links.page,
				open: openPopup,
				navigate: (url) => window.location.assign(url),
				probe: async () =>
					(await getAccessStatus({ data: { returnTo: "/" } })).signedIn,
				wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
			});
			if (outcome === "signed-in") {
				setSignIn("idle");
				await router.invalidate();
				syncNow();
			} else if (outcome === "abandoned") setSignIn("abandoned");
		} catch (error) {
			if (error instanceof NeedsConnection) setSignIn("offline");
			else setSignIn("abandoned");
		}
	}

	return (
		<>
			<SyncStatusText status={status} />
			{signedOut ? (
				<button
					type="button"
					className="font-medium underline underline-offset-4 disabled:opacity-50"
					data-testid="sync-sign-in"
					disabled={signIn === "waiting"}
					onClick={() => void startSignIn()}
				>
					Sign in to sync
				</button>
			) : null}
			{signIn === "waiting" ? (
				<output>Finish signing in in the window that opened.</output>
			) : signIn === "abandoned" ? (
				<output>Sign-in did not finish.</output>
			) : signIn === "offline" ? (
				<NeedsConnectionNote what="signing in" />
			) : null}
		</>
	);
}

function TabBar() {
	return (
		<nav
			aria-label="Sections"
			className="pb-safe fixed inset-x-0 bottom-0 border-t border-rule bg-paper/95 backdrop-blur"
		>
			<ul className="mx-auto flex max-w-xl">
				{TABS.map((tab) => (
					<li key={tab.to} className="flex-auto">
						<Link
							to={tab.to}
							activeOptions={{ exact: tab.exact }}
							className="flex h-12 items-center justify-center px-0.5 text-center text-[0.6875rem] leading-tight tracking-tight text-ink-soft min-[360px]:text-xs"
							// The active tab keeps the regular weight: a bold label is
							// wider, and each tab is as wide as its label, so the tabs
							// would shift from page to page.
							activeProps={{
								className:
									"text-ink! underline decoration-2 underline-offset-8 decoration-board-dark",
								"aria-current": "page",
							}}
						>
							{tab.label}
						</Link>
					</li>
				))}
			</ul>
		</nav>
	);
}

/** A page's title, when the device last synced (`offline.shows-last-sync`), and its body; with `needsAccount`, a Player without a Linked Account is sent to link one. */
export function Page({
	title,
	needsAccount = false,
	children,
}: {
	title: string;
	needsAccount?: boolean;
	children: ReactNode;
}) {
	const me = useCurrentMe();
	return (
		<>
			<h1 className="text-2xl">{title}</h1>
			<LastSync />
			{needsAccount && !me.account ? <NeedsAccount /> : children}
		</>
	);
}

/** What a page that needs a Linked Account shows without one. */
export function NeedsAccount() {
	return (
		<section className="flex flex-col gap-3">
			<p>
				Link your chess.com account first; this page fills in from your Games.
			</p>
			<Link
				to="/link"
				className="self-start font-medium underline underline-offset-4"
			>
				Link a chess.com account
			</Link>
		</section>
	);
}
