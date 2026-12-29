/**
 * chess-coach service worker (Workbox, built by vite-plugin-pwa's
 * injectManifest to /sw.js, the URL the 002 worker had).
 *
 * Offline (spec 004, `offline.cold-start`, `mirror.engine`): the app shell,
 * every hashed build file, the piece images and the engine are precached,
 * and the shell answers every navigation `servesShell` accepts. The server
 * renders every page as the same client-only shell (TSS_SHELL in
 * vite.config.ts), so one copy boots any
 * route; the app then renders from its IndexedDB replica. No API response
 * is cached here: data comes only from IndexedDB.
 *
 * Updates: a new worker waits until every window of the old one is closed,
 * so the version in use keeps working offline and the new one takes over at
 * the next launch (spec 004 edge case). It skips waiting only when the
 * Player taps "Update now" (SKIP_WAITING from src/client/pwa.ts). Its
 * precache is a new cache; cleanupOutdatedCaches drops the old one only
 * once it runs.
 *
 * Reminders (002, contracts/push.md): shows the daily reminder push and
 * opens its page on a tap.
 */
import { clientsClaim } from "workbox-core";
import {
	cleanupOutdatedCaches,
	matchPrecache,
	precacheAndRoute,
} from "workbox-precaching";
import { registerRoute } from "workbox-routing";

import { SHELL_URL, SKIP_WAITING, servesShell } from "./precache";

/** The slice of ServiceWorkerGlobalScope used here (the DOM lib lacks it). */
interface ExtendableEventLike extends Event {
	waitUntil(promise: Promise<unknown>): void;
}
interface PushEventLike extends ExtendableEventLike {
	data: { json(): unknown } | null;
}
interface NotificationEventLike extends ExtendableEventLike {
	notification: Notification;
}
interface WindowClientLike {
	url: string;
	focus(): Promise<WindowClientLike>;
	navigate(url: string): Promise<WindowClientLike | null>;
}
interface MessageEventLike extends Event {
	data: unknown;
}
declare const self: {
	__WB_MANIFEST: Array<{ url: string; revision: string | null }>;
	skipWaiting(): Promise<void>;
	location: Location;
	registration: ServiceWorkerRegistration;
	clients: {
		claim(): Promise<void>;
		matchAll(options: {
			type: "window";
			includeUncontrolled: boolean;
		}): Promise<WindowClientLike[]>;
		openWindow(url: string): Promise<WindowClientLike | null>;
	};
	addEventListener(
		type: "push",
		listener: (event: PushEventLike) => void,
	): void;
	addEventListener(
		type: "notificationclick",
		listener: (event: NotificationEventLike) => void,
	): void;
	addEventListener(
		type: "message",
		listener: (event: MessageEventLike) => void,
	): void;
};

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

async function appShell(): Promise<Response> {
	return (await matchPrecache(SHELL_URL)) ?? fetch(SHELL_URL);
}

registerRoute(
	({ request, url }) =>
		request.mode === "navigate" && servesShell(url.pathname),
	appShell,
);

// The Player tapped "Update now" (src/client/pwa.ts applyUpdate).
self.addEventListener("message", (event) => {
	if (event.data === SKIP_WAITING) void self.skipWaiting();
});

// Take control of open tabs once active, so the tab that turned reminders on
// can be navigated from a notification tap without a reload first. This
// does not hurry an update: an updated worker activates only after every
// window of the old one is gone, or when the Player taps Update now.
clientsClaim();

self.addEventListener("push", (event) => {
	let message = { title: "chess-coach", body: "", url: "/session" };
	try {
		message = { ...message, ...(event.data?.json() as object) };
	} catch {
		// A push with no JSON body still shows the default reminder.
	}
	event.waitUntil(
		self.registration.showNotification(message.title, {
			body: message.body,
			icon: "/icon-192.png",
			data: { url: message.url },
		}),
	);
});

self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	const url = new URL(
		event.notification.data?.url ?? "/session",
		self.location.origin,
	).href;
	event.waitUntil(
		self.clients
			.matchAll({ type: "window", includeUncontrolled: true })
			.then((windows) => {
				const open = windows.find((w) => w.url === url);
				if (open) return open.focus();
				const any = windows[0];
				// navigate() rejects on a tab this worker does not control
				// (a shift-reload skips the worker); open a window then.
				if (any)
					return any
						.navigate(url)
						.then((w) => (w ?? any).focus())
						.catch(() => self.clients.openWindow(url));
				return self.clients.openWindow(url);
			}),
	);
});
