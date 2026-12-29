import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";
import {
	QueryClient,
	QueryClientProvider,
	useQuery,
} from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";

import { queryKeys } from "#/lib/query-keys";
import type { LogEntry, SettingPayload } from "#/lib/sync-types";

/**
 * The reminder time the device knows; the fakes below change it as the
 * server and the device's log would.
 */
let deviceTime: string | null = "19:00";
let releaseAppend: () => void = () => {};
let calls: string[] = [];

mock.module("#/server/reminders.functions", () => ({
	getReminders: async () => ({ publicKey: "BKey", time: deviceTime }),
	subscribeReminders: async ({ data }: { data: { time: string } }) => {
		calls.push(`subscribe ${data.time}`);
		deviceTime = data.time;
	},
	unsubscribeReminders: async () => {
		calls.push("unsubscribe");
		deviceTime = null;
	},
}));

/** `useSync().append` for one setting entry; it resolves when the test releases it. */
function append(_kind: "setting", payload: SettingPayload): Promise<LogEntry> {
	calls.push(`setting ${payload.key} ${String(payload.value)}`);
	return new Promise((resolve) => {
		releaseAppend = () => {
			deviceTime = payload.value as string;
			resolve({
				id: "00000000-0000-7000-8000-000000000001",
				v: 1,
				kind: "setting",
				madeAt: new Date().toISOString(),
				deviceId: "d1",
				payload,
			});
		};
	});
}

const stamp = async () => ({
	id: crypto.randomUUID(),
	deviceId: "d1",
	madeAt: new Date().toISOString(),
});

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
	onLine: Object.getOwnPropertyDescriptor(navigator, "onLine"),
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

function setOnline(online: boolean) {
	Object.defineProperty(navigator, "onLine", {
		configurable: true,
		get: () => online,
	});
}

beforeEach(() => {
	deviceTime = "19:00";
	calls = [];
	setOnline(true);
});
afterEach(() => {
	if (saved.onLine) Object.defineProperty(navigator, "onLine", saved.onLine);
	else delete (navigator as { onLine?: unknown }).onLine;
});
afterAll(() => {
	if (saved.serviceWorker)
		Object.defineProperty(navigator, "serviceWorker", saved.serviceWorker);
	else delete (navigator as { serviceWorker?: unknown }).serviceWorker;
	Object.assign(window, { PushManager: saved.PushManager });
	Object.assign(globalThis, { Notification: saved.Notification });
});

const { RemindersPanel } = await import("./reminders-panel");

/** The settings page's part: the reminder time from the Player (`queryKeys.me`). */
function Harness() {
	const me = useQuery({
		queryKey: queryKeys.me,
		queryFn: async () => ({ reminderTime: deviceTime }),
	});
	if (!me.data) return null;
	return (
		<RemindersPanel
			current={me.data.reminderTime}
			append={append}
			stamp={stamp}
		/>
	);
}

function renderPanel() {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	render(
		<QueryClientProvider client={client}>
			<Harness />
		</QueryClientProvider>,
	);
}

const settle = (ms: number) =>
	act(async () => {
		await new Promise((r) => setTimeout(r, ms));
	});

test("reminder.off: tapping Off right after editing the time turns reminders off once the time is saved", async () => {
	renderPanel();
	const toggle = await screen.findByRole("switch", { name: "Daily reminder" });
	expect(toggle).toHaveAttribute("aria-checked", "true");

	const time = screen.getByLabelText("Reminder time");
	fireEvent.change(time, { target: { value: "08:30" } });
	// The tap on the switch blurs the time field first, which starts its save.
	fireEvent.blur(time);
	// A tap lands some milliseconds after the blur, while the save runs.
	await settle(20);
	expect(calls).toEqual(["setting reminder_time 08:30"]);
	fireEvent.click(toggle);
	await act(async () => {
		releaseAppend();
		await new Promise((r) => setTimeout(r, 50));
	});

	expect(calls).toEqual(["setting reminder_time 08:30", "unsubscribe"]);
	expect(await screen.findByText("Reminders are off.")).toBeInTheDocument();
});

test("settings.logged: with no connection, moving the reminder time is a setting entry on the device", async () => {
	setOnline(false);
	renderPanel();
	const time = await screen.findByLabelText("Reminder time");
	fireEvent.change(time, { target: { value: "07:15" } });
	fireEvent.blur(time);
	await settle(20);
	expect(screen.getByTestId("reminders-status")).toHaveTextContent("Saving...");
	await act(async () => {
		releaseAppend();
		await new Promise((r) => setTimeout(r, 50));
	});

	expect(calls).toEqual(["setting reminder_time 07:15"]);
	expect(
		await screen.findByText("Reminders are on, every day at 07:15."),
	).toBeInTheDocument();
	expect(screen.queryByTestId("needs-connection")).toBeNull();
});

test("004 US1.5 offline.says-needs-connection: turning reminders off with no connection says it needs one and changes nothing", async () => {
	setOnline(false);
	renderPanel();
	const toggle = await screen.findByRole("switch", { name: "Daily reminder" });
	fireEvent.click(toggle);
	await settle(20);

	expect(await screen.findByTestId("needs-connection")).toHaveTextContent(
		"Needs a connection",
	);
	expect(calls).toEqual([]);
	expect(toggle).toHaveAttribute("aria-checked", "true");
	expect(screen.getByTestId("reminders-status")).toHaveTextContent(
		"Reminders are on, every day at 19:00.",
	);
});

test("004 US1.5 offline.says-needs-connection: turning reminders on with no connection says it needs one and subscribes nothing", async () => {
	deviceTime = null;
	setOnline(false);
	renderPanel();
	const toggle = await screen.findByRole("switch", { name: "Daily reminder" });
	fireEvent.click(toggle);
	await settle(20);

	expect(await screen.findByTestId("needs-connection")).toBeInTheDocument();
	expect(calls).toEqual([]);
	expect(toggle).toHaveAttribute("aria-checked", "false");
});

test("reminder.opt-in: turning reminders on online subscribes this browser at the chosen time", async () => {
	deviceTime = null;
	renderPanel();
	const toggle = await screen.findByRole("switch", { name: "Daily reminder" });
	fireEvent.click(toggle);
	await settle(50);
	expect(calls).toEqual(["subscribe 19:00"]);
	expect(
		await screen.findByText("Reminders are on, every day at 19:00."),
	).toBeInTheDocument();
});
