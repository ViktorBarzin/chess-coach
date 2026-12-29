import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useRealtimeInvalidation } from "@viktorbarzin/realtime/react";
import { createContext, type ReactNode, useContext } from "react";

import { app } from "#/app.config";
import type { MeView } from "#/lib/views";
import { RealtimeContext } from "./realtime-context";
import { useMe } from "./use-coach";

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
 * the realtime stream lives as long as the session: the name of the Linked
 * Account, the page, and a tab bar at the thumb's reach. It opens the app
 * for the Player (useMe) before the page renders, so every page can count
 * on the Player existing.
 */
export function AppShell({
	realtime,
	children,
}: {
	realtime: boolean;
	children: ReactNode;
}) {
	const queryClient = useQueryClient();
	useRealtimeInvalidation({ queryClient, enabled: realtime });
	const me = useMe();
	return (
		<RealtimeContext.Provider value={realtime}>
			<div
				className="mx-auto flex min-h-dvh max-w-xl flex-col"
				data-testid="app-shell"
			>
				<header className="flex items-baseline justify-between gap-3 px-5 pt-4">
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
				</header>
				<main className="flex flex-1 flex-col gap-6 px-5 pt-3 pb-28">
					{me.isPending ? (
						<p className="text-ink-soft">Loading...</p>
					) : me.isError ? (
						<p role="alert">
							Could not open {app.displayName}. Reload to try again.
						</p>
					) : (
						<MeContext.Provider value={me.data}>{children}</MeContext.Provider>
					)}
				</main>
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
			</div>
		</RealtimeContext.Provider>
	);
}

/** A page's title and body; with `needsAccount`, a Player without a Linked Account is sent to link one. */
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
