import { useEffect, useState } from "react";

import { applyUpdate, updateWaiting } from "#/client/pwa";
import type { SyncStatus } from "#/lib/sync-types";

const STATE_TEXT: Record<SyncStatus["state"], string> = {
	idle: "Synced",
	syncing: "Syncing...",
	offline: "Offline",
	signed_out: "Signed out",
	upgrade: "Update the app to sync",
	error: "Sync failed, trying again",
};

/** The engine's state with the entries waiting ("3 waiting", none at 0) and refused. */
export function SyncStatusText({
	status,
	update = { waiting: updateWaiting, apply: applyUpdate },
}: {
	status: SyncStatus;
	/**
	 * The app worker's update, from src/client/pwa.ts; `null` leaves the
	 * Update now button out, for a caller that places `UpdateNow` itself.
	 */
	update?: UpdateControl | null;
}) {
	return (
		<span
			className="text-ink-soft"
			data-testid="sync-status"
			data-state={status.state}
			aria-live="polite"
		>
			{STATE_TEXT[status.state]}
			{status.unsent > 0 ? (
				<>
					{", "}
					<span className="num" data-testid="sync-pending">
						{status.unsent} waiting
					</span>
				</>
			) : null}
			{status.state === "upgrade" && update ? <UpdateNow {...update} /> : null}
			{status.rejected > 0 ? (
				<>
					{", "}
					<span className="num text-loss" data-testid="sync-rejected">
						{status.rejected} not accepted
					</span>
				</>
			) : null}
		</span>
	);
}

/**
 * Offered while the server asks for a newer app: shown once the new version
 * waits to take over, and only the Player's tap starts it (spec 004 edge
 * case "A new app version arrives").
 */
interface UpdateControl {
	/** Resolves true once a new version waits to take over. */
	waiting: () => Promise<boolean>;
	/** Starts the waiting version and reloads. */
	apply: () => Promise<void>;
}

export function UpdateNow({
	waiting = updateWaiting,
	apply = applyUpdate,
}: Partial<UpdateControl>) {
	const [ready, setReady] = useState(false);
	useEffect(() => {
		let live = true;
		void waiting().then((found) => {
			if (live) setReady(found);
		});
		return () => {
			live = false;
		};
	}, [waiting]);
	if (!ready) return null;
	return (
		<>
			{" "}
			<button
				type="button"
				className="-my-1 min-h-11 shrink-0 font-medium underline underline-offset-4"
				data-testid="sync-update"
				onClick={() => void apply()}
			>
				Update now
			</button>
		</>
	);
}
