/**
 * What the app-shell worker holds and answers, shared by vite.config.ts (which
 * builds the precache manifest), src/client/sw/sw.ts (which serves it) and
 * src/client/pwa.ts (which checks it is complete). Plain constants, so all
 * three can import it.
 */

/** The precached app shell: the server's answer to `/`, the same for every page. */
export const SHELL_URL = "/";

/** File types the worker precaches. */
export const PRECACHE_EXTENSIONS = [
	"js",
	"css",
	"svg",
	"ico",
	"png",
	"webp",
	"woff2",
	"wasm",
] as const;

/**
 * Build files the worker precaches, relative to `.output/public`: the
 * hashed JS and CSS of the client build.
 */
export const PRECACHE_GLOBS = [
	`**/*.{${PRECACHE_EXTENSIONS.join(",")}}`,
] as const;

/**
 * Files under `public/` the worker precaches too: icons, the piece images
 * under /pieces/, and the engine under /engine/ (stockfish.js and its wasm),
 * so Missed Wins play-outs work offline (`mirror.engine`). Nitro copies
 * `public/` into `.output/public` after the client build, when the precache
 * manifest is already written, so vite.config.ts adds these by hand.
 */
export function precachesPublicFile(path: string): boolean {
	const extension = path.slice(path.lastIndexOf(".") + 1);
	return (
		path !== "sw.js" &&
		(PRECACHE_EXTENSIONS as readonly string[]).includes(extension)
	);
}

/** Files the Ready Offline check looks for in the precache (`mirror.engine`). */
export const REQUIRED_PRECACHE = [
	SHELL_URL,
	"/engine/stockfish.js",
	"/engine/stockfish.wasm",
] as const;

/**
 * Navigations that always reach the network instead of the shell: the API
 * (sign-in and its callback live under /api/auth), server functions, probes,
 * and the pages that render outside the Player's app shell. /signed-in is
 * where the sign-in popup lands; it must reach the server so the session
 * cookie it carries is set by a real response.
 */
export const NAVIGATION_DENYLIST: readonly RegExp[] = [
	/^\/api\//,
	/^\/_serverFn\//,
	/^\/healthz$/,
	/^\/metrics$/,
	/^\/pending$/,
	/^\/admin(\/|$)/,
	/^\/signed-in$/,
];

/** True when the worker answers a navigation to `pathname` with the shell. */
export function servesShell(pathname: string): boolean {
	return !NAVIGATION_DENYLIST.some((pattern) => pattern.test(pathname));
}

/** The message that tells a waiting worker to take over now. */
export const SKIP_WAITING = "SKIP_WAITING";

/** Workbox's precache cache names start with this. */
export const PRECACHE_CACHE_PREFIX = "workbox-precache";
