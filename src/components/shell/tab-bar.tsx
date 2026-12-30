/**
 * The bottom bar of 5 tabs (002 `layout.nav-tabs`): Home, Train,
 * Repertoire, Progress and More, each a tap target of at least 44 by 44
 * points (`layout.actions-reachable`). More holds Weakness, Focus and
 * Settings, so their pages mark More as current. Icons from mock "A. Club
 * table".
 */
import { Link, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { cn } from "#/lib/utils";

type TabPath = "/" | "/session" | "/repertoire" | "/progress" | "/more";

interface Tab {
	to: TabPath;
	label: string;
	testId: string;
	icon: ReactNode;
	/** Whether a pathname belongs to this tab. */
	owns: (pathname: string) => boolean;
}

const under = (prefix: string) => (pathname: string) =>
	pathname === prefix || pathname.startsWith(`${prefix}/`);

/** The pages More leads to, which keep More marked. */
const MORE_PAGES = ["/more", "/weakness", "/focus", "/settings", "/link"];

function Icon({ d, width = 1.85 }: { d: string; width?: number }) {
	return (
		<svg
			aria-hidden="true"
			width="22"
			height="22"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth={width}
			strokeLinecap="round"
			strokeLinejoin="round"
			className="tab-icon"
		>
			<path d={d} />
		</svg>
	);
}

export const TABS: readonly Tab[] = [
	{
		to: "/",
		label: "Home",
		testId: "tab-home",
		icon: <Icon d="M3 10 12 3 21 10V21H15V14H9V21H3Z" />,
		// A Game Report and its training open from the home page's list (005).
		owns: (p) => p === "/" || under("/games")(p),
	},
	{
		to: "/session",
		label: "Train",
		testId: "tab-train",
		icon: (
			<Icon d="M4 21H20M6 17H18L17 14Q23 3 10 3V6L4 12L6 15L12 12M10 9h.4" />
		),
		owns: under("/session"),
	},
	{
		to: "/repertoire",
		label: "Repertoire",
		testId: "tab-repertoire",
		icon: <Icon d="M12 6Q8 3 2 5V20Q8 18 12 21Q16 18 22 20V5Q16 3 12 6V21" />,
		owns: under("/repertoire"),
	},
	{
		to: "/progress",
		label: "Progress",
		testId: "tab-progress",
		icon: <Icon d="M4 20V13M10 20V9M16 20V4M22 20V6" />,
		owns: under("/progress"),
	},
	{
		to: "/more",
		label: "More",
		testId: "tab-more",
		icon: <Icon d="M4 12h.2M12 12h.2M20 12h.2" width={3.6} />,
		owns: (p) => MORE_PAGES.some((page) => under(page)(p)),
	},
];

export function TabBar() {
	const pathname = useRouterState({ select: (s) => s.location.pathname });
	return (
		<nav
			aria-label="Sections"
			data-testid="tab-bar"
			className="pb-safe-0 border-t border-rule bg-paper"
		>
			<ul className="flex">
				{TABS.map((tab) => {
					const current = tab.owns(pathname);
					return (
						<li key={tab.to} className="flex min-w-0 flex-1 basis-0">
							<Link
								to={tab.to}
								data-testid={tab.testId}
								aria-current={current ? "page" : undefined}
								className={cn(
									"relative flex h-14 min-w-11 flex-1 flex-col items-center justify-center gap-1 text-[0.6875rem] leading-none font-medium tracking-tight whitespace-nowrap",
									current ? "font-bold text-club" : "text-ink-soft",
								)}
							>
								{current ? (
									<span
										aria-hidden="true"
										className="absolute -top-px h-[3px] w-11 rounded-b-sm bg-club"
									/>
								) : null}
								{tab.icon}
								{tab.label}
							</Link>
						</li>
					);
				})}
			</ul>
		</nav>
	);
}
