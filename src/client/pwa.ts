/// <reference types="vite-plugin-pwa/vanillajs" />
/**
 * The app-shell worker on the page side: registration, whether it holds the
 * whole precache, and the iPhone home-screen facts that
 * Ready Offline needs (src/client/ready.ts).
 */
import {
	PRECACHE_CACHE_PREFIX,
	REQUIRED_PRECACHE,
	SKIP_WAITING,
} from "#/client/sw/precache";

/** An installed app may stay open for days; look for a new version this often. */
export const WORKER_UPDATE_INTERVAL_MS = 60 * 60 * 1000;

let registering: Promise<ServiceWorkerRegistration | null> | null = null;

/**
 * Registers /sw.js once per page and resolves with its registration, or null
 * where there is no service worker (an old browser, a private window) or
 * registration fails. An update found while the app is open takes over at
 * the next launch, or when the Player taps "Update now" (applyUpdate).
 * Checks for an update hourly and whenever the app comes back to the screen.
 */
export function registerAppWorker(): Promise<ServiceWorkerRegistration | null> {
	if (registering) return registering;
	registering = (async () => {
		if (typeof navigator === "undefined" || !("serviceWorker" in navigator))
			return null;
		const { registerSW } = await import("virtual:pwa-register");
		return new Promise<ServiceWorkerRegistration | null>((resolve) => {
			registerSW({
				immediate: true,
				onRegisteredSW(_url, registration) {
					if (registration) scheduleUpdates(registration);
					resolve(registration ?? null);
				},
				onRegisterError() {
					resolve(null);
				},
			});
		});
	})();
	return registering;
}

function scheduleUpdates(registration: ServiceWorkerRegistration): void {
	const check = () => void registration.update().catch(() => {});
	setInterval(check, WORKER_UPDATE_INTERVAL_MS);
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "visible" && navigator.onLine) check();
	});
}

/**
 * Resolves true once a new version of the app waits to take over, and
 * looks for one first. Resolves false where there is none, or no worker.
 */
export async function updateWaiting(): Promise<boolean> {
	const registration = await registerAppWorker();
	if (!registration) return false;
	await registration.update().catch(() => {});
	if (registration.waiting) return true;
	const installing = registration.installing;
	if (!installing) return false;
	return new Promise((resolve) => {
		installing.addEventListener("statechange", () => {
			if (installing.state === "installed") resolve(true);
			if (installing.state === "redundant") resolve(false);
		});
	});
}

/**
 * The Player asked for the new version now: the waiting worker takes over
 * and the page reloads under it. Nothing happens without a waiting worker.
 */
export async function applyUpdate(): Promise<void> {
	const registration = await registerAppWorker();
	const waiting = registration?.waiting;
	if (!waiting) return;
	navigator.serviceWorker.addEventListener(
		"controllerchange",
		() => window.location.reload(),
		{ once: true },
	);
	waiting.postMessage(SKIP_WAITING);
}

/** The worker side of Ready Offline. */
export interface WorkerState {
	/** A worker is active for this scope. */
	workerActive: boolean;
	/** Its precache holds the shell and the engine. */
	precacheComplete: boolean;
}

/**
 * Whether an active worker exists and its precache holds the shell and the
 * engine. Workbox installs a worker only once every precache entry is
 * stored, so an active worker means a complete precache; the cache check
 * catches a browser that dropped the cache since.
 */
export async function workerState(): Promise<WorkerState> {
	if (typeof navigator === "undefined" || !("serviceWorker" in navigator))
		return { workerActive: false, precacheComplete: false };
	const registration = await navigator.serviceWorker.getRegistration("/");
	const workerActive = Boolean(registration?.active);
	if (!workerActive || typeof caches === "undefined")
		return { workerActive, precacheComplete: false };
	return { workerActive, precacheComplete: await precacheHolds(caches) };
}

/** True when one Workbox precache holds every REQUIRED_PRECACHE path. */
export async function precacheHolds(storage: CacheStorage): Promise<boolean> {
	for (const name of await storage.keys()) {
		if (!name.startsWith(PRECACHE_CACHE_PREFIX)) continue;
		const cache = await storage.open(name);
		const paths = new Set(
			(await cache.keys()).map((request) => new URL(request.url).pathname),
		);
		if (REQUIRED_PRECACHE.every((path) => paths.has(path))) return true;
	}
	return false;
}

/** An iPhone or iPad, including an iPad that reports itself as a Mac. */
export function isAppleMobile(): boolean {
	const ua = navigator.userAgent;
	return (
		/iPhone|iPad|iPod/.test(ua) ||
		(/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
	);
}

/** Runs as an app from the home screen rather than in a browser tab. */
export function isStandalone(): boolean {
	return (
		window.matchMedia("(display-mode: standalone)").matches ||
		(navigator as Navigator & { standalone?: boolean }).standalone === true
	);
}
