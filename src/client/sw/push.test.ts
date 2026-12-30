import { expect, test } from "bun:test";

import { pushMessage, showsPush } from "./push";

test("005 US5.1 push.not-when-open: a Game push shows only when no window of the app is visible; a reminder always shows", () => {
	const games = pushMessage({
		kind: "games",
		title: "chess-coach",
		body: "2 Games analysed: 3 Mistakes",
		url: "/",
	});
	expect(games).toEqual({
		kind: "games",
		title: "chess-coach",
		body: "2 Games analysed: 3 Mistakes",
		url: "/",
	});
	expect(showsPush(games, [])).toBe(true);
	expect(showsPush(games, [{ visibilityState: "hidden" }])).toBe(true);
	expect(
		showsPush(games, [
			{ visibilityState: "hidden" },
			{ visibilityState: "visible" },
		]),
	).toBe(false);
	const reminder = pushMessage({ title: "chess-coach", body: "5 Drills due" });
	expect(reminder.kind).toBeUndefined();
	expect(reminder.url).toBe("/session");
	expect(showsPush(reminder, [{ visibilityState: "visible" }])).toBe(true);
});

test("005 US5.2 push.opens: a Game push opens its url; a push with no JSON body is the default reminder", () => {
	expect(
		pushMessage({ kind: "games", title: "t", body: "b", url: "/games/g1" }).url,
	).toBe("/games/g1");
	expect(pushMessage(undefined)).toEqual({
		title: "chess-coach",
		body: "",
		url: "/session",
	});
});
