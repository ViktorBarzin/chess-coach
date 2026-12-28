import { createFileRoute, redirect } from "@tanstack/react-router";

import { app } from "#/app.config";
import { Button } from "#/components/ui/button";
import { getAccessStatus, type PageAccess } from "#/server/access.functions";

/**
 * Placeholder home page until the web-ui work replaces it. Signed-out
 * visitors see a sign-in link, so a public app answers / with 200; people
 * waiting for approval go to /pending; members see their username.
 */
export const Route = createFileRoute("/")({
	loader: async () => {
		const status = await getAccessStatus({ data: { returnTo: "/" } });
		if (status.signedIn && !status.member) throw redirect({ to: "/pending" });
		return status;
	},
	component: Home,
});

function Home() {
	const status = Route.useLoaderData();
	return status.signedIn ? (
		<Member status={status} />
	) : (
		<Landing signInUrl={status.signInUrl} />
	);
}

function Landing({ signInUrl }: { signInUrl: string }) {
	return (
		<main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 p-6">
			<h1 className="text-2xl font-semibold">{app.displayName}</h1>
			<Button asChild className="self-start">
				<a href={signInUrl}>Sign in</a>
			</Button>
		</main>
	);
}

function Member({ status }: { status: PageAccess }) {
	return (
		<main className="mx-auto flex min-h-dvh max-w-md flex-col gap-5 p-6">
			<header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
				<h1 className="text-2xl font-semibold">{app.displayName}</h1>
				<span className="flex min-w-0 items-baseline gap-3 text-sm text-muted-foreground">
					<span className="break-all" data-testid="username">
						{status.username}
					</span>
					{status.signOutUrl ? (
						<a className="underline" href={status.signOutUrl}>
							Sign out
						</a>
					) : null}
				</span>
			</header>
			{status.admin ? (
				<a className="text-sm underline" href="/admin">
					Admin
				</a>
			) : null}
		</main>
	);
}
