import { expect, test } from "@playwright/test";

import { app } from "../src/app.config";
import { addUser, call, collectErrors, signedInPage } from "./fixtures";

test("the landing page's sign-in link is the full-page sign-in when scripts cannot open a popup", async ({
	page,
}) => {
	const errors = collectErrors(page);
	await addUser("newcomer@example.com", [app.usersGroup]);
	await call("/login-as", { username: "newcomer@example.com" });
	const home = await page.goto("/");
	expect(home?.status()).toBe(200);
	const signIn = page.getByRole("link", { name: "Sign in" });
	await expect(signIn).toHaveAttribute("href", "/api/auth/start?return=%2F");
	await page.goto((await signIn.getAttribute("href")) ?? "/");
	await expect(page.getByTestId("ask-username")).toBeVisible();
	expect(errors).toEqual([]);
});

test("the sign-in popup's landing page closes itself", async ({ page }) => {
	await addUser("popup@example.com", [app.usersGroup]);
	await call("/login-as", { username: "popup@example.com" });
	await page.goto("/");
	const popup = page.waitForEvent("popup");
	await page.getByRole("link", { name: "Sign up" }).click();
	const opened = await popup;
	await opened.waitForEvent("close");
	await expect(page.getByTestId("ask-username")).toBeVisible();
});

test("a signed-out visitor who opens a Player page lands on the landing page", async ({
	page,
}) => {
	for (const path of [
		"/weakness",
		"/focus",
		"/progress",
		"/settings",
		"/link",
		"/more",
	]) {
		await page.goto(path);
		await expect(page).toHaveURL(/\/$/);
		await expect(page.getByRole("link", { name: "Sign up" })).toBeVisible();
	}
});

test("the tab bar fits a phone and every tab opens its page", async ({
	browser,
}) => {
	await addUser("tabs@example.com", [app.usersGroup]);
	const page = await signedInPage(browser, "tabs@example.com");
	const errors = collectErrors(page);
	await page.setViewportSize({ width: 390, height: 844 });
	const nav = page.getByRole("navigation", { name: "Sections" });
	// The app shell draws the page in the browser and draws it again once
	// the device store opens, so the tab bar may be between layouts.
	await expect(async () => {
		const box = await nav.boundingBox();
		if (!box) throw new Error("tab bar not laid out");
		expect(box.x + box.width).toBeLessThanOrEqual(390);
	}).toPass();
	await expect(nav.getByRole("link")).toHaveCount(5);
	for (const [tab, heading] of [
		["Train", "Today's Session"],
		["Repertoire", "Repertoire"],
		["Progress", "Progress"],
		["More", "More"],
		["Home", "Which chess.com account is yours?"],
	] as const) {
		await nav.getByRole("link", { name: tab }).click();
		await expect(
			page.getByRole("heading", { level: 1, name: heading }),
		).toBeVisible();
	}
	// Weakness, Focus and Settings open from More.
	for (const [link, heading] of [
		["Weakness Areas", "Weakness Areas"],
		["Focus", "Focus"],
		["Settings", "Settings"],
	] as const) {
		await nav.getByRole("link", { name: "More" }).click();
		await page
			.getByRole("navigation", { name: "More pages" })
			.getByRole("link", { name: new RegExp(`^${link}`) })
			.click();
		await expect(
			page.getByRole("heading", { level: 1, name: heading }),
		).toBeVisible();
	}
	expect(errors).toEqual([]);
});

test("the approval page refuses a member who is not an admin", async ({
	browser,
}) => {
	await addUser("plain@example.com", [app.usersGroup]);
	const page = await signedInPage(
		browser,
		"plain@example.com",
		"/admin/requests",
	);
	await expect(page.getByRole("alert")).toContainText("admins only");
});

test.describe("a browser in another zone and language than the server", () => {
	test.use({ timezoneId: "Pacific/Kiritimati", locale: "de-DE" });

	test("the signed-in pages hydrate without a mismatch", async ({
		browser,
	}) => {
		await addUser("zone@example.com", [app.usersGroup]);
		const page = await signedInPage(browser, "zone@example.com");
		const errors = collectErrors(page);
		await expect(page.getByTestId("ask-username")).toBeVisible();
		for (const path of ["/settings", "/focus", "/progress", "/link"]) {
			await page.goto(path);
			await page.waitForLoadState("networkidle");
		}
		await page.goto("/settings");
		await expect(page.getByLabel("Time zone")).toHaveValue(
			"Pacific/Kiritimati",
		);
		expect(errors).toEqual([]);
	});
});
