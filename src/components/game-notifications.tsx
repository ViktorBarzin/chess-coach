import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { queryKeys } from "#/lib/query-keys";
import type { LogEntry, SettingPayload } from "#/lib/sync-types";

/**
 * The Game notifications switch on /settings, beside the daily reminder and
 * separate from it (005 `push.switch`): one notification when the new
 * Games an Import Check found are Analysed. On by default for every device
 * already subscribed (`push.default-on`); a setting entry on the device, so
 * it works offline. It reuses the reminder's subscription and never asks
 * for permission itself (US5.5), so it is enabled only on a device that has
 * one.
 */
export function GameNotificationsSwitch({
	current,
	append,
	subscribedKey,
}: {
	/** The setting the device knows. */
	current: boolean;
	/** `useSync().append`: resolves once the entry is on the device. */
	append: (kind: "setting", payload: SettingPayload) => Promise<LogEntry>;
	/** Changes when the reminder subscribes or drops this device, so the check runs again. */
	subscribedKey: unknown;
}) {
	const queryClient = useQueryClient();
	const subscribed = usePushSubscribed(subscribedKey);
	const save = useMutation({
		mutationFn: (on: boolean) =>
			append("setting", {
				key: "game_notifications",
				value: on ? "on" : "off",
			}),
		networkMode: "always",
		onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.me }),
	});
	return (
		<section className="flex flex-col gap-3" data-testid="game-notifications">
			<h2 className="text-lg">New Games analysed</h2>
			<p className="text-sm text-ink-soft">
				One notification when the new Games a check found are Analysed, with
				their Mistakes. Not shown while the app is open on this device.
			</p>
			<button
				type="button"
				role="switch"
				aria-checked={current}
				aria-label="Game notifications"
				data-testid="game-notifications-toggle"
				disabled={subscribed !== true || save.isPending}
				onClick={() => save.mutate(!current)}
				className="h-11 self-start rounded-md border border-ink px-4 font-medium disabled:opacity-50 aria-checked:bg-ink aria-checked:text-paper"
			>
				{current ? "On" : "Off"}
			</button>
			{subscribed === false ? (
				<p className="text-sm" data-testid="game-notifications-needs-reminder">
					This device gets notifications once the daily reminder is turned on
					here.
				</p>
			) : null}
			{save.isError ? (
				<p role="alert" className="text-sm text-loss">
					Could not save the setting. Try again.
				</p>
			) : null}
		</section>
	);
}

/** Whether this browser holds a push subscription; null while it is asked. */
function usePushSubscribed(key: unknown): boolean | null {
	const [subscribed, setSubscribed] = useState<boolean | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `key` only asks again
	useEffect(() => {
		let live = true;
		const ask = async () => {
			const registration =
				await navigator.serviceWorker?.getRegistration("/sw.js");
			return (await registration?.pushManager.getSubscription()) != null;
		};
		ask().then(
			(yes) => live && setSubscribed(yes),
			() => live && setSubscribed(false),
		);
		return () => {
			live = false;
		};
	}, [key]);
	return subscribed;
}
