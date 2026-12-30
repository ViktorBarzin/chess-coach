import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useRealtimeInvalidation } from "@viktorbarzin/realtime/react";
import { type ReactNode, useState } from "react";

import { app } from "#/app.config";
import { ReadyOffline } from "#/client/ready-offline";
import { puzzleRatingOf } from "#/client/replica/views";
import { SyncProvider, useSync } from "#/client/sync/runtime";
import { getAccessStatus } from "#/server/access.functions";
import { getSignInLinks } from "#/server/coach.functions";
import {
	NeedsConnection,
	NeedsConnectionNote,
	needsServer,
} from "./connection";
import { RealtimeContext } from "./realtime-context";
import { replicaSnapshot, type ShellMode, ShellProvider } from "./replica";
import { MeContext } from "./shell/me";
import { PanelSkeleton } from "./shell/skeletons";
import { TabBar } from "./shell/tab-bar";
import { openPopup, signInWithPopup } from "./sign-in";
import { SyncStatusText, UpdateNow } from "./sync-status";
import { useMe } from "./use-coach";

export type { ShellMode } from "./replica";
export { useCurrentMe } from "./shell/me";
export { NeedsAccount, Page, ScrollPanel } from "./shell/page";

/**
 * The frame of every signed-in page, mounted once by the `_app` layout so
 * the realtime stream and the sync engine live as long as the session.
 * One screen high (002 `layout.no-scroll`): a grid of `100dvh` with a
 * compact header (Ready Offline, the sync status and the name of the Linked
 * Account), the page body, which never scrolls (each page scrolls inside
 * its own panels), and the bar of 5 tabs at the thumb's reach. It opens the app for the Player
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
					className="app-shell mx-auto grid h-dvh w-full max-w-xl grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden"
					data-testid="app-shell"
				>
					<header className="pt-safe relative border-b border-rule/60 px-4">
						{/* One line of fixed height that never wraps, so a longer
						    sync status cannot push the page down (002 layout.no-shift). */}
						<div className="flex h-11 flex-nowrap items-center gap-x-3 text-xs whitespace-nowrap">
							{playerId === null ? null : (
								<>
									<div className="shrink-0">
										<ReadyOffline />
									</div>
									<div className="flex min-w-0 flex-1 items-center gap-x-3">
										<SyncStatusLine mode={mode} />
									</div>
								</>
							)}
							{me.data?.account ? (
								<span
									className="ml-auto max-w-[40%] min-w-0 shrink-0 truncate text-sm font-semibold"
									data-testid="linked-username"
								>
									{me.data.account.username}
								</span>
							) : (
								<span className="ml-auto shrink-0 font-book text-sm font-semibold">
									{app.displayName}
								</span>
							)}
						</div>
					</header>
					<main
						data-testid="page-body"
						className="relative min-h-0 overflow-hidden"
					>
						{/* A refetch that fails keeps the Player already shown. */}
						{me.data ? (
							<ShellProvider mode={mode} playerId={me.data.playerId}>
								<MeContext.Provider value={me.data}>
									{children}
								</MeContext.Provider>
							</ShellProvider>
						) : me.isError ? (
							<p role="alert" className="px-4 pt-3">
								Could not open {app.displayName}. Reload to try again.
							</p>
						) : (
							<div className="flex flex-col gap-4 px-4 pt-3">
								<div className="h-7 w-1/2 animate-pulse rounded bg-muted" />
								<PanelSkeleton lines={4} />
							</div>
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
	const [open, setOpen] = useState(false);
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

	const feedback =
		signIn === "waiting" ? (
			<output>Finish signing in in the window that opened.</output>
		) : signIn === "abandoned" ? (
			<output>Sign-in did not finish.</output>
		) : signIn === "offline" ? (
			<NeedsConnectionNote what="signing in" />
		) : null;

	// The header is one line, so the status is cut short there; a tap opens
	// it in full over the page, nothing below it moves (002 layout.no-shift).
	// Its actions stay outside the cut-short text so they are always on
	// screen (002 layout.actions-reachable).
	return (
		<>
			<button
				type="button"
				aria-expanded={open}
				data-testid="sync-details"
				onClick={() => setOpen(!open)}
				className={
					open
						? "absolute inset-x-0 top-full z-20 border-b border-rule bg-paper px-4 py-3 text-left whitespace-normal shadow-xs"
						: "-my-1 min-h-11 min-w-11 flex-1 text-left"
				}
			>
				<span className={open ? "block" : "block truncate [&_output]:inline"}>
					<SyncStatusText status={status} update={null} />
					{feedback ? <> {feedback}</> : null}
				</span>
			</button>
			{/* The open details leave the row; this keeps their place so the
			    buttons after them stay put (002 layout.no-shift). */}
			{open ? <span aria-hidden className="min-w-11 flex-1" /> : null}
			{status.state === "upgrade" ? <UpdateNow /> : null}
			{signedOut ? (
				<button
					type="button"
					className="-my-1 min-h-11 shrink-0 font-medium underline underline-offset-4 disabled:opacity-50"
					data-testid="sync-sign-in"
					disabled={signIn === "waiting"}
					onClick={() => void startSignIn()}
				>
					Sign in to sync
				</button>
			) : null}
		</>
	);
}
