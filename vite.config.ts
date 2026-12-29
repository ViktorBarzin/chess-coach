import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig, type Plugin, type PluginOption } from "vite";
import { VitePWA } from "vite-plugin-pwa";

import {
	PRECACHE_GLOBS,
	precachesPublicFile,
	SHELL_URL,
} from "./src/client/sw/precache.ts";

// Bun's built-ins exist only at runtime. Server code may import them; the
// client build has no such entry, so a leak into the browser fails the build.
const bunBuiltins = ["bun", /^bun:/];

/**
 * vite-plugin-pwa predates Vite's per-environment builds and would run once
 * per environment (client, ssr, nitro), rewriting the worker after Nitro has
 * recorded its size, which truncates it when served (tasks vite.config.ts).
 * Run it in the client build only, which finishes before Nitro bakes its
 * static-asset table.
 */
function clientOnly(plugins: PluginOption[]): Plugin[] {
	return (plugins as Plugin[]).map((plugin) => ({
		...plugin,
		applyToEnvironment: (environment) => environment.name === "client",
	}));
}

/**
 * The server bundles see src/client/pwa.ts's `import("virtual:pwa-register")`
 * too, but the PWA plugin runs in the client build only; give them an inert
 * module.
 */
const pwaRegisterOnServer: Plugin = {
	name: "chess-coach:pwa-register-server-stub",
	applyToEnvironment: (environment) => environment.name !== "client",
	resolveId(id) {
		return id === "virtual:pwa-register" ? "\0pwa-register-stub" : undefined;
	},
	load(id) {
		return id === "\0pwa-register-stub"
			? "export function registerSW() { return async () => {}; }"
			: undefined;
	},
};

const PUBLIC_DIR = fileURLToPath(new URL("./public", import.meta.url));

/**
 * Precache entries for the files under public/ (icons, pieces, the engine),
 * with a content hash as revision. Nitro copies public/ into the served
 * directory only after the client build, so Workbox's glob cannot see them.
 */
function publicEntries(): { url: string; revision: string; size: number }[] {
	const entries: { url: string; revision: string; size: number }[] = [];
	for (const file of readdirSync(PUBLIC_DIR, { recursive: true })) {
		const path = String(file).split(sep).join("/");
		if (!precachesPublicFile(path)) continue;
		const body = readFileSync(join(PUBLIC_DIR, String(file)));
		entries.push({
			url: path,
			revision: createHash("md5").update(body).digest("hex"),
			size: body.length,
		});
	}
	return entries;
}

export default defineConfig({
	resolve: { tsconfigPaths: true },
	environments: {
		ssr: {
			// Every page renders on the device, from the IndexedDB replica (spec
			// 004, plan "Service worker and cold start"), so the server answers
			// every page with the same shell: the root route only, as Start's SPA
			// mode does. One precached copy of `/` then boots any route offline
			// (`offline.cold-start`). TSS_SHELL is the flag SPA mode uses; setting
			// it here avoids prerendering at build time, which would need the
			// server bundle to run under Node.
			define: { "process.env.TSS_SHELL": JSON.stringify("true") },
			build: { rolldownOptions: { external: bunBuiltins } },
		},
	},
	plugins: [
		// Bun preset: `bun .output/server/index.mjs` (ADR-0001, Runtime).
		nitro({
			preset: "bun",
			// Boot steps: JSON console, /metrics port, LISTEN at boot, graceful
			// shutdown (src/server/nitro-plugin.server.ts).
			plugins: [
				fileURLToPath(
					new URL("./src/server/nitro-plugin.server.ts", import.meta.url),
				),
			],
			rollupConfig: {
				external: bunBuiltins,
				// Radix ships "use client" directives, which mean nothing to a server bundle.
				onwarn(
					warning: { code?: string; message: string },
					warn: (log: { code?: string; message: string }) => void,
				) {
					if (warning.code !== "MODULE_LEVEL_DIRECTIVE") warn(warning);
				},
			},
		}),
		tailwindcss(),
		tanstackStart(),
		viteReact(),
		// The app-shell worker: hand-written (injectManifest), registered by
		// src/client/pwa.ts. A new version takes over at the next launch, or
		// when the Player taps Update now (spec 004 edge case "A new app
		// version arrives").
		pwaRegisterOnServer,
		...clientOnly(
			VitePWA({
				strategies: "injectManifest",
				srcDir: "src/client/sw",
				// Built to /sw.js, the URL the 002 worker had: installed apps' update
				// checks and existing push subscriptions keep working, and
				// reminders-panel.tsx registers the same worker.
				filename: "sw.ts",
				// Nitro serves the client build from here; the worker must land in it
				// before Nitro bakes its static-asset table (it builds last).
				outDir: ".output/public",
				injectRegister: null,
				// public/manifest.webmanifest is the manifest; __root.tsx links it.
				manifest: false,
				injectManifest: {
					globPatterns: [...PRECACHE_GLOBS],
					// The engine's wasm is about 1.8 MB, near Workbox's 2 MiB default.
					maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
					// public/ and the shell are not files of the client build, so
					// add them by hand. The shell's HTML references the hashed
					// assets, so a revision derived from every entry changes
					// whenever the shell does.
					manifestTransforms: [
						async (built) => {
							const known = new Set(built.map((e) => e.url));
							const entries = [
								...built,
								...publicEntries().filter((e) => !known.has(e.url)),
							];
							const hash = createHash("sha256");
							for (const e of [...entries].sort((a, b) =>
								a.url.localeCompare(b.url),
							))
								hash.update(`${e.url}@${e.revision ?? ""}\n`);
							return {
								manifest: [
									...entries,
									{
										url: SHELL_URL,
										revision: hash.digest("hex").slice(0, 16),
										size: 0,
									},
								],
							};
						},
					],
				},
				devOptions: { enabled: false },
			}),
		),
	],
});
