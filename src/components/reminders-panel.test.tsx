import { afterAll, expect, mock, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";

/** The server's reminder time; the fakes below change it as the server would. */
let serverTime: string | null = "19:00";
let releaseSave: () => void = () => {};
const calls: string[] = [];

mock.module("#/server/reminders.functions", () => ({
	getReminders: async () => ({ publicKey: "BKey", time: serverTime }),
	subscribeReminders: ({ data }: { data: { time: string } }) =>
		new Promise<void>((resolve) => {
			calls.push(`subscribe ${data.time}`);
			releaseSave = () => {
				serverTime = data.time;
				resolve();
			};
		}),
	unsubscribeReminders: async () => {
		calls.push("unsubscribe");
		serverTime = null;
	},
}));

const subscription = {
	endpoint: "https://push.example.test/me",
	toJSON: () => ({
		endpoint: "https://push.example.test/me",
		keys: { p256dh: "p", auth: "a" },
	}),
	unsubscribe: async () => true,
};
const registration = {
	pushManager: { getSubscription: async () => subscription },
};
const saved = {
	serviceWorker: Object.getOwnPropertyDescriptor(navigator, "serviceWorker"),
	PushManager: (window as { PushManager?: unknown }).PushManager,
	Notification: (globalThis as { Notification?: unknown }).Notification,
};
Object.defineProperty(navigator, "serviceWorker", {
	configurable: true,
	value: {
		register: async () => registration,
		getRegistration: async () => registration,
		ready: Promise.resolve(registration),
	},
});
Object.assign(window, { PushManager: class {} });
Object.assign(globalThis, {
	Notification: { requestPermission: async () => "granted" },
});
afterAll(() => {
	if (saved.serviceWorker)
		Object.defineProperty(navigator, "serviceWorker", saved.serviceWorker);
	else delete (navigator as { serviceWorker?: unknown }).serviceWorker;
	Object.assign(window, { PushManager: saved.PushManager });
	Object.assign(globalThis, { Notification: saved.Notification });
});

const { RemindersPanel } = await import("./reminders-panel");

test("reminder.off: tapping Off right after editing the time turns reminders off once the time is saved", async () => {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	render(
		<QueryClientProvider client={client}>
			<RemindersPanel />
		</QueryClientProvider>,
	);
	const toggle = await screen.findByRole("switch", { name: "Daily reminder" });
	expect(toggle).toHaveAttribute("aria-checked", "true");

	const time = screen.getByLabelText("Reminder time");
	fireEvent.change(time, { target: { value: "08:30" } });
	// The tap on the switch blurs the time field first, which starts its save.
	fireEvent.blur(time);
	// A tap lands some milliseconds after the blur, while the save runs.
	await act(async () => {
		await new Promise((r) => setTimeout(r, 20));
	});
	expect(calls).toEqual(["subscribe 08:30"]);
	fireEvent.click(toggle);
	await act(async () => {
		releaseSave();
		await new Promise((r) => setTimeout(r, 50));
	});

	expect(calls).toEqual(["subscribe 08:30", "unsubscribe"]);
	expect(await screen.findByText("Reminders are off.")).toBeInTheDocument();
});
