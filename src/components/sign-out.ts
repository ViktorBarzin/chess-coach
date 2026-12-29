/**
 * Signing out (spec 004 `safety.signout-warns`, `safety.keep-unsent`): one
 * sync pass first when there is a connection, so unsent entries reach the
 * server, then the device forgets who signed in and the browser signs out.
 * The Player's database stays on the device: entries still unsent are sent
 * after the same Player signs in again. The caller warns before this when
 * entries are waiting.
 */
import { forgetPlayer } from "#/client/store";
import { isOnline } from "./connection";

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

export async function signOut(deps: SignOutDeps): Promise<void> {
	const online = deps.online ?? isOnline;
	const forget = deps.forget ?? forgetPlayer;
	const post =
		deps.post ??
		((path: string) =>
			fetch(path, {
				method: "POST",
				credentials: "same-origin",
				headers: { "content-type": "application/json" },
				body: "{}",
			}));
	const navigate =
		deps.navigate ?? ((url: string) => window.location.assign(url));

	if (online()) await deps.sync().catch(() => undefined);
	forget();
	let target = "/";
	if (online()) {
		try {
			const url = await deps.signOutUrl();
			if (url) target = url;
			else await post(SIGN_OUT_PATH);
		} catch {
			// The server is gone meanwhile: the device has forgotten the
			// Player, and the browser's session ends when it expires.
		}
	}
	navigate(target);
}
