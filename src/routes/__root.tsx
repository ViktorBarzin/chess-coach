import type { QueryClient } from "@tanstack/react-query";
import {
	createRootRouteWithContext,
	HeadContent,
	Outlet,
	Scripts,
} from "@tanstack/react-router";
import type { ReactNode } from "react";

import { app } from "#/app.config";
import { Telemetry } from "#/components/telemetry";
import { getTelemetrySettings } from "#/server/telemetry.functions";
import appCss from "../styles.css?url";

interface RouterContext {
	queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<RouterContext>()({
	head: () => ({
		meta: [
			{ charSet: "utf-8" },
			{
				name: "viewport",
				content: "width=device-width, initial-scale=1, viewport-fit=cover",
			},
			{
				name: "theme-color",
				content: "#f3f5f2",
				media: "(prefers-color-scheme: light)",
			},
			{
				name: "theme-color",
				content: "#10161b",
				media: "(prefers-color-scheme: dark)",
			},
			{ name: "apple-mobile-web-app-capable", content: "yes" },
			{ name: "apple-mobile-web-app-title", content: app.displayName },
			{
				name: "description",
				content: "Train on the mistakes from your own chess.com Games.",
			},
			{ title: app.displayName },
		],
		links: [
			{ rel: "stylesheet", href: appCss },
			{ rel: "icon", href: "/favicon.ico" },
			{ rel: "manifest", href: "/manifest.webmanifest" },
			{ rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
		],
	}),
	// Telemetry settings, once per document load (sign-in reloads the page).
	loader: () => getTelemetrySettings(),
	staleTime: Number.POSITIVE_INFINITY,
	shellComponent: RootDocument,
	component: Root,
});

function Root() {
	return (
		<>
			<Telemetry settings={Route.useLoaderData()} />
			<Outlet />
		</>
	);
}

function RootDocument({ children }: { children: ReactNode }) {
	return (
		<html lang="en">
			<head>
				<HeadContent />
			</head>
			<body>
				{children}
				<Scripts />
			</body>
		</html>
	);
}
