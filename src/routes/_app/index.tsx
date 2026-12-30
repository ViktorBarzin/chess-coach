import { createFileRoute, Link } from "@tanstack/react-router";

import { app } from "#/app.config";
import { Page, useCurrentMe } from "#/components/app-shell";
import { BackfillPanel } from "#/components/backfill-panel";
import { NeedsConnectionNote, useOnline } from "#/components/connection";
import { LinkForm } from "#/components/link-form";
import { progressOf } from "#/components/session/session-state";
import { useTodaysPlan } from "#/components/session/use-training-session";
import { useBackfill } from "#/components/use-coach";

/**
 * Home. A new Player is asked for their chess.com username (US1.2); a
 * Player with a Linked Account sees today's Session with the Drills left in
 * it, their Backfill (`backfill.progress-visible`), and the way to their
 * Weakness Areas and Focus. One screen (002 `layout.no-scroll`); the
 * Linked Account sits in Settings. The signed-out landing page is the
 * `_app` layout's.
 */
export const Route = createFileRoute("/_app/")({
	component: Home,
});

function Home() {
	const me = useCurrentMe();
	const backfill = useBackfill(me.account !== null);
	const online = useOnline();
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
			<TodayLink />
			{!online && me.account.backfillState === "running" ? (
				<NeedsConnectionNote what="import progress" />
			) : backfill.data ? (
				<BackfillPanel view={backfill.data} />
			) : null}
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
			</nav>
		</Page>
	);
}

function HomeLink({
	to,
	title,
	text,
}: {
	to: "/weakness" | "/focus";
	title: string;
	text: string;
}) {
	return (
		<Link to={to} className="flex min-h-11 flex-col justify-center py-2.5">
			<span className="font-medium">{title}</span>
			<span className="text-sm text-ink-soft">{text}</span>
		</Link>
	);
}

/** The way into today's Session and how many Drills are left in it. */
function TodayLink() {
	const plan = useTodaysPlan();
	const left = plan
		? progressOf(plan.items).total - progressOf(plan.items).answered
		: null;
	return (
		<section className="flex flex-col gap-2 rounded-xl bg-tint p-4">
			<Link
				to="/session"
				className="inline-flex min-h-12 items-center justify-center rounded-xl bg-club px-5 text-lg font-semibold text-on-club"
				data-testid="home-session-link"
			>
				Start today's Session
			</Link>
			{left === null ? (
				<div
					aria-hidden="true"
					className="mx-auto h-5 w-40 animate-pulse rounded bg-muted"
				/>
			) : (
				<p
					className="num h-5 text-center text-sm leading-5 text-ink-soft"
					data-testid="session-due"
				>
					{left === 0
						? "Nothing left today."
						: `${left} ${left === 1 ? "Drill" : "Drills"} left today.`}
				</p>
			)}
		</section>
	);
}
