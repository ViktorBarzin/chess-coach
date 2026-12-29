import { useState } from "react";

/**
 * The Sign out button (spec 004 `safety.signout-warns`). With entries not
 * yet sent, or refused by the server, it warns first and offers Cancel and
 * Sign out anyway; with none it signs out at once.
 */
export function SignOutControl({
	unsent,
	rejected,
	onSignOut,
}: {
	unsent: number;
	rejected: number;
	onSignOut: () => Promise<void>;
}) {
	const [warning, setWarning] = useState(false);
	const [leaving, setLeaving] = useState(false);

	function leave() {
		setLeaving(true);
		void onSignOut().finally(() => setLeaving(false));
	}

	if (!warning)
		return (
			<button
				type="button"
				disabled={leaving}
				onClick={() => (unsent + rejected > 0 ? setWarning(true) : leave())}
				className="h-11 self-start rounded-md border border-ink px-4 font-medium disabled:opacity-50"
			>
				{leaving ? "Signing out..." : "Sign out"}
			</button>
		);
	return (
		<div
			className="flex flex-col gap-3 rounded-md border border-loss p-4"
			role="alertdialog"
			aria-label="Unsent changes"
			data-testid="signout-unsent-warning"
		>
			<p className="font-medium">
				{[
					unsent > 0
						? `${unsent} ${unsent === 1 ? "change has" : "changes have"} not reached the server yet.`
						: null,
					rejected > 0
						? `${rejected} ${rejected === 1 ? "change was" : "changes were"} not accepted by the server.`
						: null,
				]
					.filter(Boolean)
					.join(" ")}
			</p>
			<p className="text-sm">
				Changes not sent yet go first when there is a connection. If there is
				none, they stay on this device until you sign in here again.
			</p>
			<div className="flex flex-wrap gap-2">
				<button
					type="button"
					disabled={leaving}
					onClick={() => setWarning(false)}
					className="h-11 rounded-md border border-ink px-4 font-medium disabled:opacity-50"
				>
					Cancel
				</button>
				<button
					type="button"
					disabled={leaving}
					onClick={leave}
					className="h-11 rounded-md bg-loss px-4 font-medium text-white disabled:opacity-50"
				>
					{leaving ? "Signing out..." : "Sign out anyway"}
				</button>
			</div>
		</div>
	);
}
