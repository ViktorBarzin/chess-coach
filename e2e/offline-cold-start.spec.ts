import { expect, test } from "@playwright/test";

import { collectErrors } from "./fixtures";
import {
	newDevice,
	offlinePlayer,
	READY_MS,
	SEED_MS,
	signInOn,
	untilReady,
} from "./offline";

/**
 * Spec 004 US1.1 on a Player with a full Backfill (300 Games), a Focus,
 * Opening Drills and an Answer history: the app opens on today's Session
 * with no connection after every page of it was closed, and after a reload.
 */
test("004 US1.1 offline.cold-start: a Ready Offline device opens today's Session with no connection after a full close, within 3 s (outcome.offline-open-3s), and stays usable once the sign-in is gone (safety.offline-session)", async ({
	browser,
}, testInfo) => {
	test.setTimeout(SEED_MS + READY_MS + 60_000);
	const player = await offlinePlayer("coldstart", {
		focus: "middlegame",
		answers: 400,
	});
	const context = await newDevice(browser);
	const page = await signInOn(context, testInfo, player.email);
	await untilReady(page);

	await context.setOffline(true);
	for (const open of context.pages()) await open.close();
	expect(context.pages()).toHaveLength(0);

	const cold = await context.newPage();
	const errors = collectErrors(cold);
	const started = Date.now();
	await cold.goto("/session");
	const progress = cold.getByTestId("session-progress");
	await expect(progress).toBeVisible({ timeout: 10_000 });
	const openMs = Date.now() - started;
	expect(Number(await progress.getAttribute("data-total"))).toBeGreaterThan(0);
	// The Drill list sits in a closed <details>, under the start button.
	await expect(cold.getByTestId("session-item").first()).toBeAttached();
	await expect(
		cold.getByRole("button", { name: "Start today's Session" }),
	).toBeVisible();
	testInfo.annotations.push({
		type: "outcome.offline-open-3s",
		description: `${openMs} ms from navigation to today's Session, desktop Chromium, offline`,
	});
	console.log(`outcome.offline-open-3s: ${openMs} ms`);
	expect(openMs).toBeLessThan(3_000);

	// A reload with no connection opens it again.
	await cold.reload();
	await expect(cold.getByTestId("session-progress")).toBeVisible();
	// A deep link the device never opened starts too.
	await cold.goto("/progress");
	await expect(
		cold.getByRole("heading", { level: 1, name: "Progress" }),
	).toBeVisible();
	expect(
		errors.filter(
			(e) => !/net::ERR_INTERNET_DISCONNECTED|Failed to fetch/.test(e),
		),
	).toEqual([]);

	// safety.offline-session: back online with the sign-in gone, the device
	// still opens the Player's Session from its replica and offers to sign
	// in again to sync, whatever the age of the sign-in.
	await context.clearCookies();
	await context.setOffline(false);
	await cold.goto("/session");
	await expect(cold.getByTestId("session-progress")).toBeVisible();
	await expect(cold.getByTestId("sync-sign-in")).toBeVisible();
	// The one-line header cuts the status short; its actions must still lie
	// inside the header and the status must open in full on a tap
	// (002 layout.actions-reachable). toBeVisible passes on clipped elements.
	const header = await cold.locator("header").boundingBox();
	const signIn = await cold.getByTestId("sync-sign-in").boundingBox();
	const details = cold.getByTestId("sync-details");
	const toggle = await details.boundingBox();
	expect(header && signIn && toggle).toBeTruthy();
	if (header && signIn && toggle) {
		expect(signIn.x).toBeGreaterThanOrEqual(header.x);
		expect(signIn.x + signIn.width).toBeLessThanOrEqual(
			header.x + header.width,
		);
		expect(toggle.width).toBeGreaterThanOrEqual(44);
	}
	await details.click();
	await expect(details).toHaveAttribute("aria-expanded", "true");
	const status = await cold.getByTestId("sync-status").boundingBox();
	const statusFits = await cold
		.getByTestId("sync-status")
		.evaluate((el) => el.scrollWidth <= (el.parentElement?.clientWidth ?? 0));
	expect(status?.width).toBeGreaterThan(0);
	expect(statusFits).toBe(true);
	await context.close();
});
