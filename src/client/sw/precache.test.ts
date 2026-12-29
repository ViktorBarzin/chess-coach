import { expect, test } from "bun:test";

import { servesShell } from "./precache";

test("offline.cold-start: every page of the app opens from the precached shell", () => {
	for (const path of [
		"/",
		"/session",
		"/repertoire",
		"/progress",
		"/weakness/endgame",
		"/settings",
		"/a/never/visited/deep/link",
	])
		expect(servesShell(path)).toBe(true);
});

test("offline.cold-start: the API, sign-in and pages outside the app shell reach the network", () => {
	for (const path of [
		"/api/sync/pull",
		"/api/auth/start",
		"/_serverFn/abc",
		"/healthz",
		"/metrics",
		"/pending",
		"/admin",
		"/admin/requests",
		"/signed-in",
	])
		expect(servesShell(path)).toBe(false);
	// Only whole names: a page that merely starts the same way still opens offline.
	expect(servesShell("/administer")).toBe(true);
	expect(servesShell("/pending-drills")).toBe(true);
});
