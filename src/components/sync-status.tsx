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
export function SyncStatusText({ status }: { status: SyncStatus }) {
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
