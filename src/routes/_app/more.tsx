import { createFileRoute, Link } from "@tanstack/react-router";

import { Page, useCurrentMe } from "#/components/app-shell";

/**
 * More (002 `layout.nav-tabs`), path /more: the pages the bar of 5 tabs
 * has no room for, Weakness, Focus and Settings. The Linked Account and
 * signing out sit in Settings.
 */
export const Route = createFileRoute("/_app/more")({
	component: MorePage,
});

const PAGES = [
	{
		to: "/weakness",
		title: "Weakness Areas",
		text: "What costs you the most win chance per Game, and the Mistakes behind it.",
		testId: "more-weakness",
	},
	{
		to: "/focus",
		title: "Focus",
		text: "This week's area to train extra, and your own pick.",
		testId: "more-focus",
	},
	{
		to: "/settings",
		title: "Settings",
		text: "Training, reminders, your chess.com account and signing out.",
		testId: "more-settings",
	},
] as const;

function MorePage() {
	const me = useCurrentMe();
	return (
		<Page title="More">
			<nav aria-label="More pages">
				<ul className="flex flex-col divide-y divide-rule border-y border-rule">
					{PAGES.map((p) => (
						<li key={p.to}>
							<Link
								to={p.to}
								data-testid={p.testId}
								className="flex min-h-14 items-center gap-3 py-3"
							>
								<span className="flex min-w-0 flex-1 flex-col">
									<span className="font-semibold">{p.title}</span>
									<span className="text-sm text-ink-soft">
										{p.to === "/settings" && me.account
											? `Linked to ${me.account.username}. ${p.text}`
											: p.text}
									</span>
								</span>
								<svg
									aria-hidden="true"
									width="18"
									height="18"
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									strokeWidth="2"
									strokeLinecap="round"
									strokeLinejoin="round"
									className="shrink-0 text-ink-soft"
								>
									<path d="m9 6 6 6-6 6" />
								</svg>
							</Link>
						</li>
					))}
				</ul>
			</nav>
		</Page>
	);
}
