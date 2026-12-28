import { expect, test } from "@playwright/test";

import { app } from "../src/app.config";
import {
	analysedOrder,
	chesscomPlayer,
	collectErrors,
	linkFromHome,
	newPlayer,
} from "./fixtures";

test.use({ viewport: { width: 390, height: 844 } });

test("001 US2.2 backfill.progress-visible: imported and Analysed Games out of the total, and the time left", async ({
	browser,
}) => {
	test.setTimeout(120_000);
	const username = await chesscomPlayer(30);
	const { page } = await newPlayer(browser, "watcher", app.usersGroup);
	const errors = collectErrors(page);
	await linkFromHome(page, username);

	const backfill = page.getByTestId("backfill");
	await expect(backfill).toHaveAttribute("data-state", "running");
	await expect(page.getByTestId("backfill-total")).toHaveText("30", {
		timeout: 30_000,
	});
	await expect(page.getByTestId("backfill-imported")).toHaveText("30");
	await expect(page.getByTestId("backfill-eta")).toBeVisible({
		timeout: 30_000,
	});
	const bar = page.getByRole("progressbar", { name: "Games analysed" });
	await expect(bar).toHaveAttribute("aria-valuemax", "30");
	// The count moves without a reload.
	await expect
		.poll(async () => Number(await bar.getAttribute("aria-valuenow")), {
			timeout: 30_000,
		})
		.toBeGreaterThan(0);
	await expect(page.getByTestId("backfill-analysed")).toHaveText("30", {
		timeout: 90_000,
	});
	await expect(backfill).toHaveAttribute("data-state", "done");
	expect(errors).toEqual([]);
});

test("001 US2.3 backfill.newest-first: Backfill Games finish Analysis newest first", async ({
	browser,
}) => {
	test.setTimeout(120_000);
	const username = await chesscomPlayer(20);
	const { page } = await newPlayer(browser, "orderly", app.usersGroup);
	await linkFromHome(page, username);
	await expect(page.getByTestId("linked-username")).toHaveText(username);

	await expect
		.poll(async () => (await analysedOrder(username)).length, {
			timeout: 90_000,
		})
		.toBe(20);
	const done = await analysedOrder(username);
	const endTimes = done.map((g) => Date.parse(g.endTime));
	const newestFirst = [...endTimes].sort((a, b) => b - a);
	expect(endTimes).toEqual(newestFirst);
});
