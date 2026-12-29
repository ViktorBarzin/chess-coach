/**
 * Signing out (spec 004 `safety.signout-warns`, `safety.keep-unsent`): one
 * sync pass first when there is a connection, so unsent entries reach the
 * server, then the device forgets who signed in and the browser signs out.
 * The Player's database stays on the device: entries still unsent are sent
 * after the same Player signs in again. The caller warns before this when
 * entries are waiting.
 *
 * With no connection the browser's session cannot end yet, so the sign-out
 * stays pending on the device and `finishPendingSignOut` ends it on the next
 * open that reaches the server, before anyone sees the Player's data again.
 */
import { forgetPlayer } from "#/client/store";
import { isNetworkFailure, isOnline } from "./connection";

/** Better Auth's sign-out, where sign-out is not a link (app-auth `signOutUrl`). */
export const SIGN_OUT_PATH = "/api/auth/sign-out";

export interface SignOutDeps {
	/** One sync pass; resolves when it ends, however it ends. */
	sync(): Promise<unknown>;
	online?: () => boolean;
	forget?: () => void;
	/** The sign-out link (`getAccessStatus`); null when sign-out is a POST. */
	signOutUrl: () => Promise<string | null>;
	post?: (path: string) => Promise<unknown>;
	navigate?: (url: string) => void;
}

const PENDING_KEY = "chess-coach:sign-out-pending";

function storage(): Storage | null {
	try {
		return globalThis.localStorage ?? null;
	} catch {
		return null;
	}
}

async function postSignOut(path: string): Promise<void> {
	const response = await fetch(path, {
		method: "POST",
		credentials: "same-origin",
		headers: { "content-type": "application/json" },
		body: "{}",
	});
	if (!response.ok) throw new Error(`sign-out answered ${response.status}`);
}

/** A sign-out the browser could not finish yet, for lack of a connection. */
export function signOutPending(): boolean {
	return (storage()?.getItem(PENDING_KEY) ?? null) !== null;
}

/**
 * Ends a pending sign-out once the server answers (the `_app` loader):
 * "none" when no sign-out was pending, "ended" when the session is gone
 * (it had expired, or the POST ended it), or the sign-out link to follow.
 * Either way a failed POST leaves the sign-out pending, for the next open:
 * one that got no answer throws, as any request with no connection does;
 * one the server refused gives "failed", and the app shows no data.
 */
export async function finishPendingSignOut(
	status: { signedIn: boolean; signOutUrl: string | null },
	post: (path: string) => Promise<unknown> = postSignOut,
): Promise<"none" | "ended" | "failed" | { follow: string }> {
	if (!signOutPending()) return "none";
	if (status.signedIn && status.signOutUrl) {
		storage()?.removeItem(PENDING_KEY);
		return { follow: status.signOutUrl };
	}
	if (status.signedIn) {
		try {
			await post(SIGN_OUT_PATH);
		} catch (error) {
			if (isNetworkFailure(error) || !isOnline()) throw error;
			console.warn("sign-out: the server refused the late sign-out", error);
			return "failed";
		}
	}
	storage()?.removeItem(PENDING_KEY);
	return "ended";
}

export async function signOut(deps: SignOutDeps): Promise<void> {
	const online = deps.online ?? isOnline;
	const forget = deps.forget ?? forgetPlayer;
	const post = deps.post ?? postSignOut;
	const navigate =
		deps.navigate ?? ((url: string) => window.location.assign(url));

	if (online()) await deps.sync().catch(() => undefined);
	forget();
	storage()?.setItem(PENDING_KEY, "1");
	let target = "/";
	if (online()) {
		try {
			const url = await deps.signOutUrl();
			if (url) target = url;
			else await post(SIGN_OUT_PATH);
			storage()?.removeItem(PENDING_KEY);
		} catch {
			// The server is gone meanwhile: the sign-out stays pending and
			// ends on the next open that reaches the server.
		}
	}
	navigate(target);
}
