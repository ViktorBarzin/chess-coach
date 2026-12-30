import { afterAll, beforeEach, expect, test } from "bun:test";
import {
	QueryClient,
	QueryClientProvider,
	useQuery,
} from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";

import { queryKeys } from "#/lib/query-keys";
import type { LogEntry, SettingPayload } from "#/lib/sync-types";

import { GameNotificationsSwitch } from "./game-notifications";

/** What the device's log says; `append` changes it as the log would. */
let deviceValue: "on" | "off" | null = null;
let entries: SettingPayload[] = [];
let subscription: object | null = { endpoint: "https://push.example.test/me" };
let permissionAsked = 0;

async function append(
	_kind: "setting",
	payload: SettingPayload,
): Promise<LogEntry> {
	entries.push(payload);
	deviceValue = payload.value as "on" | "off";
	return {
		id: "00000000-0000-7000-8000-000000000001",
		v: 2,
		kind: "setting",
		madeAt: new Date().toISOString(),
		deviceId: "d1",
		payload,
	};
}

const saved = {
	serviceWorker: Object.getOwnPropertyDescriptor(navigator, "serviceWorker"),
	Notification: (globalThis as { Notification?: unknown }).Notification,
};
Object.defineProperty(navigator, "serviceWorker", {
	configurable: true,
	value: {
		getRegistration: async () => ({
			pushManager: { getSubscription: async () => subscription },
		}),
	},
});
Object.assign(globalThis, {
	Notification: {
		requestPermission: async () => {
			permissionAsked++;
			return "granted";
		},
	},
});
afterAll(() => {
	if (saved.serviceWorker)
		Object.defineProperty(navigator, "serviceWorker", saved.serviceWorker);
	else delete (navigator as { serviceWorker?: unknown }).serviceWorker;
	Object.assign(globalThis, { Notification: saved.Notification });
});

beforeEach(() => {
	deviceValue = null;
	entries = [];
	subscription = { endpoint: "https://push.example.test/me" };
	permissionAsked = 0;
});

/** The settings page's part: the setting from the Player (`queryKeys.me`), missing means on. */
function Harness() {
	const me = useQuery({
		queryKey: queryKeys.me,
		queryFn: async () => ({ gameNotifications: deviceValue !== "off" }),
	});
	if (!me.data) return null;
	return (
		<GameNotificationsSwitch
			current={me.data.gameNotifications}
			append={append}
			subscribedKey={null}
		/>
	);
}

function renderSwitch() {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	render(
		<QueryClientProvider client={client}>
			<Harness />
		</QueryClientProvider>,
	);
}

test("005 US5.4 push.switch: Game notifications start on and turn off with a setting entry on the device, leaving the reminder alone", async () => {
	renderSwitch();
	const toggle = await screen.findByRole("switch", {
		name: "Game notifications",
	});
	expect(toggle).toHaveAttribute("aria-checked", "true");
	await act(async () => {
		await new Promise((r) => setTimeout(r, 20));
	});
	expect(toggle).toBeEnabled();
	fireEvent.click(toggle);
	await act(async () => {
		await new Promise((r) => setTimeout(r, 50));
	});
	expect(entries).toEqual([{ key: "game_notifications", value: "off" }]);
	expect(
		await screen.findByRole("switch", { name: "Game notifications" }),
	).toHaveAttribute("aria-checked", "false");
	expect(permissionAsked).toBe(0);
});

test("005 US5.5 push.default-on: on a device with no subscription the switch is disabled and nothing asks for permission", async () => {
	subscription = null;
	renderSwitch();
	expect(
		await screen.findByTestId("game-notifications-needs-reminder"),
	).toBeInTheDocument();
	const toggle = screen.getByRole("switch", { name: "Game notifications" });
	expect(toggle).toBeDisabled();
	fireEvent.click(toggle);
	await act(async () => {
		await new Promise((r) => setTimeout(r, 20));
	});
	expect(entries).toEqual([]);
	expect(permissionAsked).toBe(0);
});
