import { createFileRoute, Link } from "@tanstack/react-router";

import { app } from "#/app.config";
import { Page, useCurrentMe } from "#/components/app-shell";
import { BackfillPanel } from "#/components/backfill-panel";
import { LinkForm } from "#/components/link-form";
import { useBackfill } from "#/components/use-coach";

/**
 * Home. A new Player is asked for their chess.com username (US1.2); a
 * Player with a Linked Account sees their Backfill
 * (`backfill.progress-visible`) and the way to every page. The signed-out
 * landing page is the `_app` layout's.
 */
export const Route = createFileRoute("/_app/")({
	component: Home,
});

function Home() {
	const me = useCurrentMe();
	const backfill = useBackfill(me.account !== null);
	if (!me.account)
		return (
			<Page title="Which chess.com account is yours?">
				<section className="flex flex-col gap-4" data-testid="ask-username">
					<p className="text-ink-soft">
						{app.displayName} imports your blitz and rapid Games from it. Nobody
						asks you to prove it is yours: chess.com Games are public.
					</p>
					<LinkForm />
				</section>
			</Page>
		);
	return (
		<Page title="Your Games">
			{backfill.data ? <BackfillPanel view={backfill.data} /> : null}
			<nav
				aria-label="Your analysis"
				className="flex flex-col divide-y divide-rule border-y border-rule"
			>
				<HomeLink
					to="/weakness"
					title="Weakness Areas"
					text="What costs you the most win chance per Game."
				/>
				<HomeLink
					to="/focus"
					title="This week's Focus"
					text="The area to train extra, and why."
				/>
				<HomeLink
					to="/progress"
					title="Progress"
					text="Your ratings and each area's cost over time."
				/>
				<HomeLink
					to="/link"
					title="chess.com account"
					text={`Linked to ${me.account.username}. Switch account.`}
				/>
			</nav>
		</Page>
	);
}

function HomeLink({
	to,
	title,
	text,
}: {
	to: "/weakness" | "/focus" | "/progress" | "/link";
	title: string;
	text: string;
}) {
	return (
		<Link to={to} className="flex flex-col py-3">
			<span className="font-medium">{title}</span>
			<span className="text-sm text-ink-soft">{text}</span>
		</Link>
	);
}
