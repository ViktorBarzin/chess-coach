import type { QueryClient } from "@tanstack/react-query";
import {
	ClientOnly,
	createRootRouteWithContext,
	HeadContent,
	Outlet,
	Scripts,
} from "@tanstack/react-router";
import { type ReactNode, useEffect, useState } from "react";

import { app } from "#/app.config";
import { registerAppWorker } from "#/client/pwa";
import { Telemetry } from "#/components/telemetry";
import {
	type BrowserTelemetrySettings,
	getTelemetrySettings,
} from "#/server/telemetry.functions";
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
				content: "#f9fbf7",
				media: "(prefers-color-scheme: light)",
			},
			{
				name: "theme-color",
				content: "#152a25",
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
	shellComponent: RootDocument,
	component: Root,
});

/**
 * The server renders only this root, as a client-only shell (TSS_SHELL in
 * vite.config.ts), and the service worker answers every navigation with a
 * precached copy of it, offline included. So nothing here may depend on who
 * asked: telemetry settings, which name the signed-in person, load on the
 * device after start, and with no connection telemetry stays off.
 *
 * Every page under the root renders on the device only, so the Outlet is
 * client-only too. React hydrates the shell lazily; offline the device's
 * replica can finish the route's loader first, and a page rendered into the
 * shell's empty HTML during hydration is React error #418. ClientOnly
 * renders nothing while hydrating, as the server did, and the page after.
 * (The route option `ssr: false` would say the same, but the client build
 * drops it in shell mode.)
 */
function Root() {
	const [telemetry, setTelemetry] = useState<BrowserTelemetrySettings | null>(
		null,
	);
	useEffect(() => {
		void registerAppWorker();
		let live = true;
		getTelemetrySettings()
			.catch(() => null)
			.then((settings) => {
				if (live) setTelemetry(settings);
			});
		return () => {
			live = false;
		};
	}, []);
	return (
		<>
			<Telemetry settings={telemetry} />
			<ClientOnly>
				<Outlet />
			</ClientOnly>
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
