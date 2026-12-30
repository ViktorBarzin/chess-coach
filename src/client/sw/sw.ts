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
 * opens its page on a tap. Game notifications (005 contracts/push-games.md)
 * come the same way with `kind: "games"`, and are closed at once while a
 * window of the app is visible (`push.not-when-open`).
 */
import { clientsClaim } from "workbox-core";
import {
	cleanupOutdatedCaches,
	matchPrecache,
	precacheAndRoute,
} from "workbox-precaching";
import { registerRoute } from "workbox-routing";

import { SHELL_URL, SKIP_WAITING, servesShell } from "./precache";
import { pushMessage, showsPush } from "./push";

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
	visibilityState: DocumentVisibilityState;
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
	let json: unknown;
	try {
		json = event.data?.json();
	} catch {
		// A push with no JSON body still shows the default reminder.
	}
	const message = pushMessage(json);
	// Every push shows a notification: WebKit revokes a subscription after
	// repeated pushes that show none, and that subscription carries the
	// reminders too. One that should not stay (`push.not-when-open`) is
	// closed at once instead of never shown, and silent so it neither sounds
	// nor vibrates in the moment before it closes.
	event.waitUntil(
		self.clients
			.matchAll({ type: "window", includeUncontrolled: true })
			.then(async (windows) => {
				const tag = crypto.randomUUID();
				const shows = showsPush(message, windows);
				await self.registration.showNotification(message.title, {
					body: message.body,
					icon: "/icon-192.png",
					tag,
					silent: !shows,
					data: { url: message.url },
				});
				if (shows) return;
				for (const shown of await self.registration.getNotifications({ tag }))
					shown.close();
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
