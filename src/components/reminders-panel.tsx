import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { settingEntry } from "#/components/device";
import { queryKeys } from "#/lib/query-keys";
import {
	getReminders,
	subscribeReminders,
	unsubscribeReminders,
} from "#/server/reminders.functions";

/**
 * The daily reminder on /settings (spec 002 US5): a switch and a time of
 * day. Turning it on subscribes this browser to web push and stores the
 * time (`reminder.opt-in`); turning it off drops this browser's
 * subscription and the time (`reminder.off`). Safari on an iPhone or iPad
 * can only receive push from a home-screen app, so there it explains how
 * to add one first (`reminder.ios-install`).
 */
export function RemindersPanel() {
	const queryClient = useQueryClient();
	const reminders = useQuery({
		queryKey: queryKeys.reminders,
		queryFn: () => getReminders(),
	});
	const [draft, setDraft] = useState<string | null>(null);
	const [iosHelp, setIosHelp] = useState(false);
	/** The save a blur of the time field started, while it runs. */
	const timeSave = useRef<Promise<unknown> | null>(null);
	const [offQueued, setOffQueued] = useState(false);
	const saved = () =>
		Promise.all(
			[queryKeys.reminders, queryKeys.me].map((queryKey) =>
				queryClient.invalidateQueries({ queryKey }),
			),
		);
	const turnOn = useMutation({
		mutationFn: async (time: string) => {
			const publicKey = reminders.data?.publicKey ?? null;
			if (publicKey === null)
				throw new Problem("Reminders are not available yet.");
			const sub = await pushSubscription(publicKey);
			const { endpoint, keys } = sub.toJSON();
			if (!endpoint || !keys?.p256dh || !keys.auth)
				throw new Problem("This browser gave no push subscription.");
			await subscribeReminders({
				data: {
					...settingEntry(window.localStorage),
					endpoint,
					keys: { p256dh: keys.p256dh, auth: keys.auth },
					time,
				},
			});
		},
		onSuccess: saved,
	});
	const turnOff = useMutation({
		mutationFn: async () => {
			const registration =
				await navigator.serviceWorker?.getRegistration("/sw.js");
			const sub = await registration?.pushManager.getSubscription();
			await unsubscribeReminders({
				data: {
					...settingEntry(window.localStorage),
					endpoint: sub?.endpoint ?? null,
				},
			});
			await sub?.unsubscribe();
		},
		onSuccess: saved,
	});

	if (reminders.isPending)
		return <p className="text-ink-soft">Loading reminders...</p>;
	if (reminders.isError)
		return <p role="alert">Could not load the reminder setting.</p>;
	const current = reminders.data.time;
	const on = current !== null;
	const time = draft ?? current ?? "19:00";
	const busy = turnOn.isPending || turnOff.isPending || offQueued;
	// A time save keeps the switch live: the tap that blurred the time field
	// is often the tap on the switch, and a disabled switch would drop it.
	const switchBusy = offQueued || (busy && timeSave.current === null);
	const failure = turnOn.error ?? turnOff.error;

	function saveTime(next: string) {
		const save = turnOn.mutateAsync(next).catch(() => {
			// Shown from turnOn.error.
		});
		timeSave.current = save;
		void save.finally(() => {
			if (timeSave.current === save) timeSave.current = null;
		});
	}

	function toggle() {
		const pending = timeSave.current;
		if (pending !== null) {
			// Reminders are on while their time saves: turn them off after it,
			// so the off entry is the later one.
			setOffQueued(true);
			void pending.then(() => {
				setOffQueued(false);
				turnOff.mutate();
			});
			return;
		}
		if (on) {
			turnOff.mutate();
			return;
		}
		if (needsHomeScreen()) {
			setIosHelp(true);
			return;
		}
		turnOn.mutate(time);
	}

	return (
		<section className="flex flex-col gap-3" data-testid="reminders">
			<h2 className="text-lg">Daily reminder</h2>
			<p className="text-sm text-ink-soft">
				One notification a day at this time, with the number of Drills due. None
				on a day you already trained.
			</p>
			<div className="flex flex-wrap items-end gap-3">
				<button
					type="button"
					role="switch"
					aria-checked={on}
					aria-label="Daily reminder"
					data-testid="reminders-toggle"
					disabled={switchBusy}
					onClick={toggle}
					className="h-11 rounded-md border border-ink px-4 font-medium disabled:opacity-50 aria-checked:bg-ink aria-checked:text-paper"
				>
					{on ? "On" : "Off"}
				</button>
				<label className="flex flex-col gap-1">
					<span className="text-sm font-medium">Time</span>
					<input
						type="time"
						data-testid="reminders-time"
						aria-label="Reminder time"
						value={time}
						disabled={busy}
						onChange={(e) => {
							const next = e.target.value;
							if (!/^\d\d:\d\d$/.test(next)) return;
							setDraft(next);
						}}
						onBlur={() => {
							// Save once the Player leaves the field, not on each
							// keystroke: "08" passes through a valid "01:00" on its way.
							if (on && draft !== null && draft !== current) saveTime(draft);
						}}
						className="num h-11 rounded-md border border-rule bg-paper px-3 text-base"
					/>
				</label>
			</div>
			<p className="text-sm" data-testid="reminders-status" aria-live="polite">
				{busy
					? "Saving..."
					: on
						? `Reminders are on, every day at ${current}.`
						: "Reminders are off."}
			</p>
			{failure ? (
				<p role="alert" className="text-sm text-loss">
					{failure instanceof Problem
						? failure.message
						: "Could not change the reminder. Try again."}
				</p>
			) : null}
			{iosHelp && !on ? <IosHelp /> : null}
		</section>
	);
}

function IosHelp() {
	return (
		<div
			className="flex flex-col gap-2 rounded-md border border-rule p-4"
			data-testid="reminders-ios-help"
		>
			<p className="font-medium">Add chess-coach to your Home Screen first</p>
			<p className="text-sm">
				On iPhone and iPad, Safari sends notifications only to apps on the Home
				Screen, and it needs iOS 16.4 or later.
			</p>
			<ol className="list-decimal pl-5 text-sm">
				<li>Tap the Share button in Safari.</li>
				<li>Tap "Add to Home Screen", then "Add".</li>
				<li>
					Open chess-coach from the Home Screen and turn reminders on here.
				</li>
			</ol>
		</div>
	);
}

/** A message for the Player, shown as it is. */
class Problem extends Error {}

/** An iPhone or iPad, including an iPad that reports itself as a Mac. */
function isAppleMobile(): boolean {
	const ua = navigator.userAgent;
	return (
		/iPhone|iPad|iPod/.test(ua) ||
		(/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
	);
}

function isStandalone(): boolean {
	return (
		window.matchMedia("(display-mode: standalone)").matches ||
		(navigator as Navigator & { standalone?: boolean }).standalone === true
	);
}

function needsHomeScreen(): boolean {
	return isAppleMobile() && !isStandalone();
}

async function pushSubscription(publicKey: string): Promise<PushSubscription> {
	if (!("serviceWorker" in navigator) || !("PushManager" in window))
		throw new Problem("This browser cannot show reminders.");
	const registration = await navigator.serviceWorker.register("/sw.js");
	const permission = await Notification.requestPermission();
	if (permission !== "granted")
		throw new Problem(
			"Notifications are blocked. Allow them for this site in the browser settings.",
		);
	await navigator.serviceWorker.ready;
	const existing = await registration.pushManager.getSubscription();
	if (existing) return existing;
	return registration.pushManager.subscribe({
		userVisibleOnly: true,
		applicationServerKey: base64UrlBytes(publicKey),
	});
}

function base64UrlBytes(value: string): Uint8Array<ArrayBuffer> {
	const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
	const raw = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
	return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
