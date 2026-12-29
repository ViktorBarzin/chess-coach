import { expect, test } from "@playwright/test";

import { call } from "./fixtures";
import { indicator, offlinePlayer } from "./offline";

/**
 * Spec 004 `ready.ios-home-screen` in iPhone Safari (the ios-webkit
 * project): in a browser tab, not from the home screen, Ready Offline never
 * shows and the panel says why.
 */
test("004 ready.ios-home-screen: in an iPhone browser tab Ready Offline does not show, and the panel asks to add the app to the Home Screen", async ({
	page,
}) => {
	test.setTimeout(180_000);
	const player = await offlinePlayer("iostab", { games: 20, answers: 20 });
	await call("/login-as", { username: player.email });
	await page.goto(`/api/auth/start?return=${encodeURIComponent("/session")}`);
	await expect(page).toHaveURL(/\/session$/);
	await expect(page.getByTestId("session-progress")).toBeVisible({
		timeout: 60_000,
	});
	const button = indicator(page);
	await expect(button).toHaveAttribute("data-ready", "false");
	await button.click();
	const item = page.getByTestId("ready-item-home_screen");
	await expect(item).toBeVisible();
	await expect(item).toContainText("Home Screen");
});
