import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { Page, useCurrentMe } from "#/components/app-shell";
import { NeedsConnection, NeedsConnectionNote } from "#/components/connection";
import { LinkForm, linkFailure, useLinkAccount } from "#/components/link-form";
import { formatUtc } from "#/lib/format-time";

/**
 * Link or switch the chess.com account (`link.switch-keeps-work`), and
 * switch back to a set-aside one (`link.switch-back`).
 */
export const Route = createFileRoute("/_app/link")({
	component: LinkPage,
});

function LinkPage() {
	return (
		<Page title="chess.com account">
			<LinkBody />
		</Page>
	);
}

function LinkBody() {
	const me = useCurrentMe();
	const navigate = useNavigate();
	const home = () => void navigate({ to: "/" });
	const switchBack = useLinkAccount(home);
	const switchFailure = switchBack.data ? linkFailure(switchBack.data) : null;
	return (
		<>
			{me.account ? (
				<section className="flex flex-col gap-2">
					<p>
						Linked to{" "}
						<strong data-testid="current-account">{me.account.username}</strong>{" "}
						since {formatUtc(me.account.linkedAt)}.
					</p>
					<p className="text-sm text-ink-soft">
						Switching sets it aside: its Games, Mistakes and your work on them
						stay, and come back as they were if you link it again.
					</p>
				</section>
			) : null}
			<section className="flex flex-col gap-3">
				<h2 className="text-lg">
					{me.account ? "Switch to another account" : "Link your account"}
				</h2>
				<LinkForm
					submitLabel={me.account ? "Switch account" : "Link account"}
					onLinked={home}
				/>
			</section>
			{me.setAside.length > 0 ? (
				<section className="flex flex-col gap-3" data-testid="set-aside">
					<h2 className="text-lg">Set aside</h2>
					<ul className="flex flex-col divide-y divide-rule border-y border-rule">
						{me.setAside.map((a) => (
							<li
								key={a.username}
								className="flex items-center justify-between gap-3 py-3"
							>
								<span className="flex flex-col">
									<span className="font-medium">{a.username}</span>
									<span className="text-xs text-ink-soft">
										Set aside {formatUtc(a.setAsideAt)}
									</span>
								</span>
								<button
									type="button"
									disabled={switchBack.isPending}
									onClick={() => switchBack.mutate(a.username)}
									className="h-11 rounded-md border border-ink px-3 text-sm font-medium disabled:opacity-50"
								>
									Switch back
								</button>
							</li>
						))}
					</ul>
					{switchBack.error instanceof NeedsConnection ? (
						<NeedsConnectionNote what="switching account" />
					) : null}
					{switchFailure ? (
						<p role="alert" className="text-sm text-loss">
							{switchFailure}
						</p>
					) : null}
				</section>
			) : null}
		</>
	);
}
