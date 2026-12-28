/**
 * Sign-in in a popup (tasks ADR 0004), so the 004 service worker never
 * caches Authentik's pages and the app keeps its state. The popup runs the
 * OIDC round trip and lands on /signed-in, which closes itself. The opener
 * polls for the session, because that is the one signal every browser's
 * popup behaviour allows. A refused popup gets the full-page sign-in.
 */
export const POLL_MS = 1_000;
/** Long enough for a password, a passkey or a captcha. */
export const TIMEOUT_MS = 180_000;

export type SignInOutcome = "signed-in" | "navigated" | "abandoned";

interface PopupHandle {
	readonly closed: boolean;
	close(): void;
}

export interface SignInDeps {
	/** Sign-in that returns to /signed-in. */
	popupUrl: string;
	/** Sign-in that returns to the page, for a refused popup. */
	pageUrl: string;
	open(url: string): PopupHandle | null;
	navigate(url: string): void;
	/** True once this browser has a session. */
	probe(): Promise<boolean>;
	wait(ms: number): Promise<void>;
}

export async function signInWithPopup(
	deps: SignInDeps,
): Promise<SignInOutcome> {
	const popup = deps.open(deps.popupUrl);
	if (!popup) {
		deps.navigate(deps.pageUrl);
		return "navigated";
	}
	for (let waited = 0; waited < TIMEOUT_MS; waited += POLL_MS) {
		await deps.wait(POLL_MS);
		// Probe before `closed`: the popup closes itself on success.
		if (await deps.probe()) {
			popup.close();
			return "signed-in";
		}
		if (popup.closed) break;
	}
	return "abandoned";
}

export function openPopup(url: string): PopupHandle | null {
	return window.open(
		url,
		"chess-coach-signin",
		"popup=yes,width=480,height=720",
	);
}
