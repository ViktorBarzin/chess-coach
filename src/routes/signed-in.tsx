import { createFileRoute } from "@tanstack/react-router";
import { useEffect } from "react";

import { app } from "#/app.config";

/**
 * Where the sign-in popup lands (tasks ADR 0004): it closes itself, and the
 * opener, which polls for the session, takes over. Opened on its own, it
 * links home.
 */
export const Route = createFileRoute("/signed-in")({
	component: SignedIn,
});

function SignedIn() {
	useEffect(() => {
		if (window.opener) window.close();
	}, []);
	return (
		<main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6">
			<p>You are signed in. You can close this window.</p>
			<a href="/" className="underline underline-offset-4">
				Open {app.displayName}
			</a>
		</main>
	);
}
