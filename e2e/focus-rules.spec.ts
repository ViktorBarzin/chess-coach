import { expect, type Page, test } from "@playwright/test";

import { app } from "../src/app.config";
import {
	boardFen,
	currentDrill,
	playerTurn,
	playMove,
	puzzlePlayer,
	someMove,
} from "./fixtures";

test.use({ viewport: { width: 390, height: 844 } });

/** Pause the page's clock a moment from its own now; timers then move only with runFor. */
async function pauseClock(page: Page): Promise<void> {
	const now = await page.evaluate(() => Date.now());
	await page.clock.pauseAt(now + 50);
}

test("002 US2.1 focus-rule.rushed-wait: with Rushed Moves the board takes no move for 5 seconds and shows the countdown", async ({
	browser,
}) => {
	test.setTimeout(90_000);
	const { page, errors } = await puzzlePlayer(
		browser,
		"rushed",
		app.usersGroup,
		"rushed",
		(p) => p.clock.install(),
	);
	await page.getByTestId("session-start").click();
	const { id } = await currentDrill(page);
	expect(id).toMatch(/^p:/);

	const countdown = page.getByTestId("drill-countdown");
	await expect(countdown).toBeVisible();
	await pauseClock(page);
	await expect(countdown).toHaveText(/^[1-5]$/);
	const fen = await playerTurn(page);
	await playMove(page, someMove(fen));
	// Not taken: the position stands and no verdict shows.
	expect(await boardFen(page)).toBe(fen);
	await expect(page.getByTestId("drill-verdict")).toHaveCount(0);

	await page.clock.runFor(5_100);
	await expect(countdown).toHaveCount(0);
	await page.clock.resume();
	await playMove(page, someMove(fen));
	await expect(page.getByTestId("drill-verdict")).toBeVisible();
	expect(errors).toEqual([]);
});

test("002 US2.2 focus-rule.time-trouble-clock: with Time Trouble a clock runs, and at zero the Drill is not Solved", async ({
	browser,
}) => {
	test.setTimeout(90_000);
	const { page, errors } = await puzzlePlayer(
		browser,
		"clocked",
		app.usersGroup,
		"time_trouble",
		(p) => p.clock.install(),
	);
	await page.getByTestId("session-start").click();
	const { id } = await currentDrill(page);
	expect(id).toMatch(/^p:/);

	const clock = page.getByTestId("drill-clock");
	await expect(clock).toBeVisible();
	await pauseClock(page);
	await expect(clock).toHaveText(/^0:(10|0\d)$/);
	await page.clock.runFor(10_500);
	const verdict = page.getByTestId("drill-verdict");
	await expect(verdict).toHaveText("Not solved");
	await expect(verdict).toHaveAttribute("data-solved", "false");
	await expect(page.getByText("The clock ran out.")).toBeVisible();
	await page.clock.resume();
	// The Answer counts: the Session moved on by one.
	await expect(page.getByTestId("session-progress")).toHaveAttribute(
		"data-answered",
		"1",
	);
	expect(errors).toEqual([]);
});
