/*
 * chess-coach service worker: shows the daily reminder (contracts/push.md)
 * and opens its page on a tap. Spec 004 adds offline caching here; until
 * then it caches nothing.
 */

self.addEventListener("push", (event) => {
	let message = { title: "chess-coach", body: "", url: "/session" };
	try {
		message = { ...message, ...event.data.json() };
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
				if (any) return any.navigate(url).then((w) => (w ?? any).focus());
				return self.clients.openWindow(url);
			}),
	);
});
