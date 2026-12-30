import { expect, type Page, test } from "@playwright/test";

import { app } from "../src/app.config";
import {
	call,
	chesscomPlayer,
	collectErrors,
	linkFromHome,
	newPlayer,
} from "./fixtures";

test.use({ viewport: { width: 390, height: 844 } });

const CANDIDATES = [
	"opening",
	"middlegame",
	"endgame",
	"rushed",
	"time_trouble",
	"missed_wins",
];

async function backfilled(page: Page, games: number): Promise<string> {
	const username = await chesscomPlayer(games);
	await linkFromHome(page, username);
	await expect(page.getByTestId("backfill")).toHaveAttribute(
		"data-state",
		"done",
		{ timeout: 90_000 },
	);
	return username;
}

test("weakness.visible: each area's cost, the Games it is based on, and the Mistakes behind it", async ({
	browser,
}) => {
	test.setTimeout(120_000);
	const { page } = await newPlayer(browser, "weak", app.usersGroup);
	const errors = collectErrors(page);
	await backfilled(page, 12);
	await page.goto("/weakness");
	await expect(page.getByTestId("weakness-games")).toContainText(
		"over your last 12 Analysed Games",
		{ timeout: 30_000 },
	);
	const rows = page.getByTestId("cost-row");
	await expect(rows).toHaveCount(6);
	for (const c of CANDIDATES)
		await expect(
			page.locator(`[data-testid=cost-row][data-candidate=${c}]`),
		).toContainText("pts per Game");

	// The costliest area has Mistakes; each shows a board, the move played,
	// the engine's move and its line.
	await rows.first().getByRole("link").click();
	await expect(page).toHaveURL(/\/weakness\/[a-z_]+$/);
	const mistake = page.getByTestId("mistake").first();
	await expect(mistake).toBeVisible();
	await expect(mistake.getByTestId("board")).toBeVisible();
	await expect(mistake.getByTestId("mistake-played")).toHaveText(/\?$/);
	await expect(mistake.getByTestId("mistake-best")).not.toBeEmpty();
	await expect(mistake.getByTestId("mistake-line")).not.toBeEmpty();
	expect(errors).toEqual([]);
});

test("focus.explains and focus.override: every candidate's cost, the pick, an override until switched back", async ({
	browser,
}) => {
	test.setTimeout(120_000);
	const { page } = await newPlayer(browser, "focused", app.usersGroup);
	await backfilled(page, 24);
	await page.goto("/focus");
	const effective = page.getByTestId("focus-effective");
	await expect(effective).toBeVisible({ timeout: 30_000 });
	const rows = page.getByTestId("cost-row");
	await expect(rows).toHaveCount(6);
	// The highest cost is the one marked as the Focus.
	await expect(rows.first()).toHaveAttribute("data-highlight", "true");
	const auto = await effective.textContent();

	const other = auto === "Endgame" ? "Opening" : "Endgame";
	await page.getByRole("tab", { name: "Pick your own" }).click();
	const pick = page.getByRole("radio", { name: new RegExp(`^${other}`) });
	await pick.click();
	await expect(pick).toBeChecked();
	await expect(effective).toHaveText(other);
	await expect(page.getByTestId("focus-summary")).toContainText(
		"It stays until you switch back to automatic.",
	);
	await page.reload();
	await expect(page.getByTestId("focus-effective")).toHaveText(other);

	await page.getByRole("tab", { name: "Pick your own" }).click();
	const automatic = page.getByRole("radio", { name: /^Automatic/ });
	await automatic.click();
	await expect(automatic).toBeChecked();
	await expect(page.getByTestId("focus-effective")).toHaveText(auto ?? "");
});

test("focus.too-few-games: with fewer than 10 Analysed Games no Focus is picked and the Games needed show", async ({
	browser,
}) => {
	test.setTimeout(120_000);
	const { page } = await newPlayer(browser, "fewgames", app.usersGroup);
	await backfilled(page, 4);
	await page.goto("/focus");
	await expect(page.getByTestId("focus-too-few")).toHaveText(
		"No Focus yet: 6 more Analysed Games are needed.",
		{ timeout: 30_000 },
	);
});

test("access.delete-account: a Player confirms deletion, is signed out, and comes back as a new Player", async ({
	browser,
}) => {
	test.setTimeout(120_000);
	const { page, email } = await newPlayer(browser, "leaver", app.usersGroup);
	await backfilled(page, 3);
	await page.goto("/settings");
	await page.getByRole("tab", { name: "Account" }).click();
	await page.getByRole("button", { name: "Delete account" }).click();
	const confirm = page.getByRole("alertdialog", {
		name: "Confirm account deletion",
	});
	await expect(confirm).toBeVisible();
	await confirm.getByRole("button", { name: "Keep my account" }).click();
	await expect(confirm).toHaveCount(0);

	await page.getByRole("button", { name: "Delete account" }).click();
	await confirm.getByRole("button", { name: "Delete my account" }).click();
	await expect(page.getByRole("link", { name: "Sign up" })).toBeVisible();

	// Signing in again finds nothing of the old Player.
	await call("/login-as", { username: email });
	await page.goto("/api/auth/start?return=%2F");
	await expect(page.getByTestId("ask-username")).toBeVisible();
	await expect(page.getByTestId("linked-username")).toHaveCount(0);
});

test("the tab bar fits a 320 px phone: every label shows whole", async ({
	browser,
}, testInfo) => {
	const { page } = await newPlayer(browser, "narrow", app.usersGroup);
	await page.setViewportSize({ width: 320, height: 640 });
	// Check with the longest label active too; each tab stays put across pages.
	const boxes: string[] = [];
	for (const path of ["/settings", "/repertoire"]) {
		await page.goto(path);
		const tabs = page
			.getByRole("navigation", { name: "Sections" })
			.getByRole("link");
		await expect(tabs).toHaveCount(5);
		// A label wider than its column spills into the next tab and is cut off.
		const clipped = await tabs.evaluateAll((links) =>
			links
				.filter((a) => {
					const text = document.createRange();
					text.selectNodeContents(a);
					return (
						text.getBoundingClientRect().width > a.getBoundingClientRect().width
					);
				})
				.map((a) => a.textContent),
		);
		// A tab that wraps onto a second row doubles the bar's height.
		const tops = await tabs.evaluateAll((links) =>
			links.map((a) => Math.round(a.getBoundingClientRect().top)),
		);
		await page.screenshot({
			path: testInfo.outputPath(`tabs-320${path.replace("/", "-")}.png`),
		});
		expect(clipped).toEqual([]);
		expect(new Set(tops).size).toBe(1);
		// No tab runs past the screen's right edge.
		const right = await tabs
			.last()
			.evaluate((a) => a.getBoundingClientRect().right);
		expect(right).toBeLessThanOrEqual(320);
		boxes.push(
			JSON.stringify(
				await tabs.evaluateAll((links) =>
					links.map((a) => {
						const r = a.getBoundingClientRect();
						return [Math.round(r.left), Math.round(r.width)];
					}),
				),
			),
		);
	}
	expect(boxes[1]).toBe(boxes[0] as string);
});
