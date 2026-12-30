/**
 * A page inside the AppShell's body (002 `layout.no-scroll`): the title
 * with when the device last synced (004 `offline.shows-last-sync`), then
 * the body, which takes the height left. The page itself never scrolls:
 * a page whose content fits sets nothing, and its body only scrolls on a
 * screen smaller than 390 by 844; a page with its own panels or tabs sets
 * `scroll={false}` and scrolls inside them.
 */
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { cn } from "#/lib/utils";
import { LastSync } from "../replica";
import { useCurrentMe } from "./me";

export function Page({
	title,
	needsAccount = false,
	scroll = true,
	children,
}: {
	title: string;
	needsAccount?: boolean;
	/** False when the page lays out its own scrolling panels. */
	scroll?: boolean;
	children: ReactNode;
}) {
	const me = useCurrentMe();
	const blocked = needsAccount && !me.account;
	return (
		<div className="flex h-full min-h-0 flex-col" data-testid="page">
			<div className="flex shrink-0 flex-wrap items-baseline justify-between gap-x-3 px-4 pt-2 pb-2">
				<h1 className="text-[1.5rem] tracking-tight">{title}</h1>
				<LastSync />
			</div>
			<div
				data-testid="page-panel"
				className={cn(
					"flex min-h-0 flex-1 flex-col gap-3 px-4 pb-3",
					scroll || blocked
						? "overflow-y-auto overscroll-contain"
						: "overflow-hidden",
				)}
			>
				{blocked ? <NeedsAccount /> : children}
			</div>
		</div>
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
				className="inline-flex min-h-11 items-center self-start font-medium underline underline-offset-4"
			>
				Link a chess.com account
			</Link>
		</section>
	);
}

/** A list or text longer than its space: it scrolls inside, the page does not. */
export function ScrollPanel({
	children,
	className,
	testId,
}: {
	children: ReactNode;
	className?: string;
	testId?: string;
}) {
	return (
		<div
			data-testid={testId}
			className={cn(
				"min-h-0 flex-1 overflow-y-auto overscroll-contain",
				className,
			)}
		>
			{children}
		</div>
	);
}
