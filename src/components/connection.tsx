/**
 * Actions that need the server (spec 004 `offline.says-needs-connection`):
 * linking or changing the Linked Account, import progress, turning
 * reminders on or off, the time zone and deleting the account. Each checks
 * `navigator.onLine` before it starts and treats a request that never got
 * an answer the same way, so the Player is told it needs a connection and
 * nothing on the device changes.
 */
import { useSyncExternalStore } from "react";

/** Thrown by `needsServer` instead of starting, or for a request with no answer. */
export class NeedsConnection extends Error {
	constructor() {
		super("Needs a connection");
		this.name = "NeedsConnection";
	}
}

export function isOnline(): boolean {
	return typeof navigator === "undefined" || navigator.onLine !== false;
}

/**
 * A fetch that got no answer: the browser rejects it with a TypeError
 * ("Failed to fetch", "Load failed", "NetworkError ..."). An answer with an
 * error status is not one; the server functions throw their own error then.
 */
export function isNetworkFailure(error: unknown): boolean {
	return error instanceof TypeError || error instanceof NeedsConnection;
}

/** Runs `request` only with a connection; a request that got no answer is NeedsConnection. */
export async function needsServer<T>(request: () => Promise<T>): Promise<T> {
	if (!isOnline()) throw new NeedsConnection();
	try {
		return await request();
	} catch (error) {
		if (isNetworkFailure(error) || !isOnline()) throw new NeedsConnection();
		throw error;
	}
}

function subscribe(onChange: () => void): () => void {
	window.addEventListener("online", onChange);
	window.addEventListener("offline", onChange);
	return () => {
		window.removeEventListener("online", onChange);
		window.removeEventListener("offline", onChange);
	};
}

/** `navigator.onLine`, kept current by the online and offline events. */
export function useOnline(): boolean {
	return useSyncExternalStore(subscribe, isOnline, () => true);
}

/** What an action that needs the server shows instead of running. */
export function NeedsConnectionNote({ what }: { what?: string }) {
	return (
		<output
			className="block text-sm text-ink-soft"
			data-testid="needs-connection"
		>
			Needs a connection{what ? `: ${what}` : ""}. Nothing on this device
			changed.
		</output>
	);
}
