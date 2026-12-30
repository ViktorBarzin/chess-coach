import { expect, type Page, test } from "@playwright/test";

import { app } from "../src/app.config";
import {
	chesscomPlayer,
	collectErrors,
	linkFromHome,
	newPlayer,
	ratings,
} from "./fixtures";

test.use({ viewport: { width: 390, height: 844 } });

async function backfilled(page: Page, username: string): Promise<void> {
	await linkFromHome(page, username);
	await expect(page.getByTestId("backfill")).toHaveAttribute(
		"data-state",
		"done",
		{ timeout: 90_000 },
	);
}

test("001 US6.1 progress.rating-history: blitz and rapid ratings after each Game over time", async ({
	browser,
}) => {
	test.setTimeout(120_000);
	const username = await chesscomPlayer(15);
	const { page } = await newPlayer(browser, "rated", app.usersGroup);
	const errors = collectErrors(page);
	await backfilled(page, username);
	const games = await ratings(username);
	const blitz = games.filter((g) => g.timeClass === "blitz");
	const rapid = games.filter((g) => g.timeClass === "rapid");

	await page.getByRole("link", { name: "Progress" }).first().click();
	await expect(page).toHaveURL(/\/progress$/);
	const blitzChart = page.getByRole("img", { name: /^Blitz rating over time/ });
	const rapidChart = page.getByRole("img", { name: /^Rapid rating over time/ });
	await expect(blitzChart.locator("[data-point]")).toHaveCount(blitz.length);
	await expect(rapidChart.locator("[data-point]")).toHaveCount(rapid.length);
	await expect(page.getByTestId("rating-blitz-latest")).toHaveText(
		String(blitz.at(-1)?.rating),
	);
	await expect(page.getByTestId("rating-rapid-latest")).toHaveText(
		String(rapid.at(-1)?.rating),
	);
	expect(errors).toEqual([]);
});

test("001 US6.2 progress.area-history: each Weakness Area's cost per week", async ({
	browser,
}) => {
	test.setTimeout(120_000);
	// 15 Games, one every 31 hours: about three weeks.
	const username = await chesscomPlayer(15);
	const { page } = await newPlayer(browser, "weekly", app.usersGroup);
	await backfilled(page, username);
	await page.goto("/progress");
	await page.getByRole("tab", { name: "Areas by week" }).click();
	const rows = page.getByTestId("area-week-row");
	await expect(rows).toHaveCount(6, { timeout: 60_000 });
	for (const candidate of [
		"opening",
		"middlegame",
		"endgame",
		"rushed",
		"time_trouble",
		"missed_wins",
	])
		await expect(
			page.locator(`[data-testid=area-week-row][data-candidate=${candidate}]`),
		).toBeVisible();
	await expect
		.poll(async () => rows.first().locator("[data-week]").count(), {
			timeout: 60_000,
		})
		.toBeGreaterThanOrEqual(2);
});

test("001 US6.3 progress.target-rating: a blitz target shows on the blitz chart with the distance; clearing removes it", async ({
	browser,
}) => {
	test.setTimeout(120_000);
	const username = await chesscomPlayer(9);
	const { page } = await newPlayer(browser, "aiming", app.usersGroup);
	await backfilled(page, username);
	const blitz = (await ratings(username)).filter(
		(g) => g.timeClass === "blitz",
	);
	const latest = blitz.at(-1)?.rating ?? 0;

	await page.goto("/settings");
	await page.getByLabel("Blitz target rating").fill("2000");
	await page.getByRole("button", { name: "Set blitz target" }).click();
	await expect(page.getByTestId("target-current-blitz")).toHaveText(
		"Current target: 2000",
	);

	await page.goto("/progress");
	// A horizontal SVG line has no height, so Playwright never calls it visible.
	await expect(page.getByTestId("target-blitz-line")).toBeAttached();
	await expect(page.getByTestId("target-blitz")).toHaveText(
		`Target 2000: ${2000 - latest} to go to 2000`,
	);
	await expect(page.getByTestId("target-rapid")).toHaveCount(0);

	await page.goto("/settings");
	await page.getByRole("button", { name: "Clear blitz target" }).click();
	await expect(page.getByTestId("target-current-blitz")).toHaveCount(0);
	await page.goto("/progress");
	await expect(page.getByTestId("rating-blitz")).toBeVisible();
	await expect(page.getByTestId("target-blitz-line")).toHaveCount(0);
	await expect(page.getByTestId("target-blitz")).toHaveCount(0);
});
