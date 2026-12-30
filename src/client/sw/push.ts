/**
 * What the service worker does with a push (002 contracts/push.md, 005
 * contracts/push-games.md). Kept apart from sw.ts so it runs in a test.
 */

export interface PushMessage {
	/** "games" for a Game notification (005); absent for the daily reminder. */
	kind?: string;
	title: string;
	body: string;
	url: string;
}

const DEFAULT: PushMessage = {
	title: "chess-coach",
	body: "",
	url: "/session",
};

/** The push's JSON over the reminder's defaults; anything else is the default reminder. */
export function pushMessage(json: unknown): PushMessage {
	return json !== null && typeof json === "object"
		? { ...DEFAULT, ...(json as Partial<PushMessage>) }
		: { ...DEFAULT };
}

/**
 * Whether it stays shown: a Game notification is closed at once while a
 * window of the app is visible on this device, whose list already updates
 * (005 `push.not-when-open`). A reminder always stays. sw.ts shows every
 * push first, since WebKit drops a subscription whose pushes show nothing.
 */
export function showsPush(
	message: PushMessage,
	windows: readonly { visibilityState: DocumentVisibilityState }[],
): boolean {
	if (message.kind !== "games") return true;
	return !windows.some((w) => w.visibilityState === "visible");
}
