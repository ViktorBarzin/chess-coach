import { useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { app } from "#/app.config";
import { getAccessStatus } from "#/server/access.functions";
import { openPopup, signInWithPopup } from "./sign-in";

/**
 * What a signed-out visitor sees (`signup.landing`): what chess-coach does
 * with their Games, and one way in. Sign-up and sign-in are the same
 * Authentik flow; its page offers Google, GitHub or an email with a
 * passkey, behind a captcha (`signup.open`).
 */
export function Landing({ links }: { links: { popup: string; page: string } }) {
	const router = useRouter();
	const [state, setState] = useState<"idle" | "waiting" | "abandoned">("idle");

	async function start(event: React.MouseEvent) {
		event.preventDefault();
		setState("waiting");
		const outcome = await signInWithPopup({
			popupUrl: links.popup,
			pageUrl: links.page,
			open: openPopup,
			navigate: (url) => window.location.assign(url),
			probe: async () =>
				(await getAccessStatus({ data: { returnTo: "/" } })).signedIn,
			wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
		});
		if (outcome === "signed-in") await router.invalidate();
		else if (outcome === "abandoned") setState("abandoned");
	}

	return (
		<main className="mx-auto flex min-h-dvh max-w-xl flex-col gap-10 px-6 pt-14 pb-10">
			<header className="flex flex-col gap-4">
				<p className="text-sm text-ink-soft">{app.displayName}</p>
				<h1 className="text-4xl leading-tight">
					Train on the mistakes from your own chess.com Games.
				</h1>
				<p className="max-w-prose text-lg text-ink-soft">
					Link your chess.com username. {app.displayName} analyses your last 300
					blitz and rapid Games with Stockfish, finds the moves that cost you
					the most, and tells you which part of your play to work on this week.
				</p>
			</header>

			<figure className="flex flex-col gap-2 border-y border-rule py-5 font-book">
				<p className="text-lg">
					<span className="num">23.</span>{" "}
					<span className="font-semibold">Qxd5?</span>{" "}
					<span className="num text-loss">-18.4</span>
				</p>
				<p>
					<span className="text-ink-soft">Better </span>
					<span className="font-semibold text-gain">Nf3</span>
					<span className="text-ink-soft"> Qd6 Re1 O-O</span>
				</p>
				<figcaption className="font-sans text-sm text-ink-soft">
					Every Mistake comes with the move you played, the engine's move and
					what it cost in win chance.
				</figcaption>
			</figure>

			<section className="flex flex-col gap-3" aria-label="Sign up or sign in">
				<div className="flex flex-wrap gap-3">
					<a
						href={links.page}
						onClick={start}
						className="inline-flex h-11 items-center rounded-md bg-ink px-6 font-medium text-paper"
					>
						Sign up
					</a>
					<a
						href={links.page}
						onClick={start}
						className="inline-flex h-11 items-center rounded-md border border-ink px-6 font-medium"
					>
						Sign in
					</a>
				</div>
				<p className="text-sm text-ink-soft">
					With Google, GitHub or an email and passkey. Free, and no approval
					step.
				</p>
				{state === "waiting" ? (
					<output className="text-sm">
						Finish signing in in the window that opened.
					</output>
				) : state === "abandoned" ? (
					<output className="text-sm">
						Sign-in did not finish.{" "}
						<a href={links.page} className="underline underline-offset-4">
							Sign in on this page
						</a>
						.
					</output>
				) : null}
			</section>
		</main>
	);
}
