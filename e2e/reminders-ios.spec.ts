import { expect, test } from "@playwright/test";

import { app } from "../src/app.config";
import { addUser, call, collectErrors, freshEmail } from "./fixtures";

/**
 * Runs in the ios-webkit project (iPhone 13 Safari, not on the Home
 * Screen). The `page` fixture carries the device's user agent and touch, so
 * this signs in on it the way fixtures.signedInPage does on a new context.
 */
test("002 US5.3 reminder.ios-install: turning reminders on in Safari explains the Home Screen and iOS 16.4", async ({
	page,
}) => {
	const email = freshEmail("ios");
	await addUser(email, [app.usersGroup]);
	await call("/login-as", { username: email });
	const errors = collectErrors(page);
	await page.goto(`/api/auth/start?return=${encodeURIComponent("/settings")}`);
	await page.getByRole("tab", { name: "Reminders" }).click();

	const toggle = page.getByTestId("reminders-toggle");
	await expect(toggle).toHaveAttribute("aria-checked", "false");
	await expect(page.getByTestId("reminders-ios-help")).toHaveCount(0);

	await toggle.click();

	const help = page.getByTestId("reminders-ios-help");
	await expect(help).toBeVisible();
	await expect(help).toContainText("Add to Home Screen");
	await expect(help).toContainText("iOS 16.4 or later");
	await expect(toggle).toHaveAttribute("aria-checked", "false");
	await expect(page.getByTestId("reminders-status")).toHaveText(
		"Reminders are off.",
	);
	// Nothing was subscribed. The app's worker is registered on every page for
	// offline use (004 offline.cold-start), so what reminder.ios-install rules
	// out is a push subscription outside the home-screen app.
	const subscriptions = await page.evaluate(async () => {
		if (!("serviceWorker" in navigator)) return [];
		const registrations = await navigator.serviceWorker.getRegistrations();
		return Promise.all(
			registrations.map(async (r) =>
				"pushManager" in r
					? Boolean(await r.pushManager.getSubscription())
					: false,
			),
		);
	});
	expect(subscriptions.filter(Boolean)).toEqual([]);
	expect(errors).toEqual([]);
});
