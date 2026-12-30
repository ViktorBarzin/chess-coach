import { expect, type Page, test } from "@playwright/test";
import { Chess } from "chess.js";

import { app } from "../src/app.config";
import {
	boardFen,
	combinationOf,
	currentDrill,
	FIXTURE_PUZZLES,
	lineMoveNow,
	mistakeOf,
	playerTurn,
	playMove,
	puzzlePlayer,
	seedCombinationPlayer,
	signedInPage,
	someMove,
	tapHint,
	tapReset,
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
	// Now the move is taken: the solution's move stays on the board.
	await playMove(page, puzzleMoves(id, fen).right);
	await expect(page.getByTestId("drill-board")).not.toHaveAttribute(
		"data-fen",
		fen,
	);
	await expect(page.getByTestId("drill-try-message")).toHaveCount(0);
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

/** The fixture puzzle's first Player move, and a legal move that is not right there. */
function puzzleMoves(
	id: string,
	fen: string,
): { right: string; wrong: string } {
	const puzzle = FIXTURE_PUZZLES[id];
	if (!puzzle) throw new Error(`${id} is not a fixture puzzle`);
	const right = puzzle.moves[1] ?? "";
	const chess = new Chess(fen);
	const wrong = chess
		.moves({ verbose: true })
		.find((m) => m.from + m.to !== right && !m.san.endsWith("#"));
	if (!wrong) throw new Error(`no wrong move in ${fen}`);
	return { right, wrong: wrong.from + wrong.to + (wrong.promotion ?? "") };
}

test("002 US2.7 focus-rule.rushed-each-try: with Rushed Moves the wait and countdown start again after a wrong Try is taken back and after a Reset", async ({
	browser,
}) => {
	test.setTimeout(90_000);
	const { page, errors } = await puzzlePlayer(
		browser,
		"rushedtries",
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
	const fen = await playerTurn(page);
	const { right, wrong } = puzzleMoves(id, fen);
	await page.clock.runFor(5_100);
	await expect(countdown).toHaveCount(0);

	// A wrong Try is taken back, and the board waits 5 seconds again.
	await playMove(page, wrong);
	await expect(page.getByTestId("drill-try-message")).toHaveText(
		"Not the best move. Try again.",
	);
	// Past the take-back and the board's 300 ms move animation, which runs on
	// the paused page clock: until it ends, the moving piece covers the square.
	await page.clock.runFor(400);
	expect(await boardFen(page)).toBe(fen);
	await expect(countdown).toHaveText("5");
	await playMove(page, right);
	expect(await boardFen(page)).toBe(fen);
	await page.clock.runFor(2_000);
	await expect(countdown).toHaveText("3");

	// A Reset starts the wait again too.
	await tapReset(page);
	await expect(countdown).toHaveText("5");
	await page.clock.runFor(5_100);
	await expect(countdown).toHaveCount(0);
	await page.clock.resume();
	await playMove(page, right);
	await expect(page.getByTestId("drill-board")).not.toHaveAttribute(
		"data-fen",
		fen,
	);
	expect(errors).toEqual([]);
});

test("002 US2.8 focus-rule.clock-across-tries: with Time Trouble a wrong Try, a Hint and a Reset do not restart the clock, and at zero the Review opens", async ({
	browser,
}) => {
	test.setTimeout(90_000);
	const { page, errors } = await puzzlePlayer(
		browser,
		"clocktries",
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
	const fen = await playerTurn(page);
	const { wrong } = puzzleMoves(id, fen);
	const seconds = async () =>
		Number(((await clock.textContent()) ?? "").split(":")[1]);
	const start = await seconds();

	await page.clock.runFor(3_000);
	await playMove(page, wrong);
	await expect(page.getByTestId("drill-try-message")).toBeVisible();
	await page.clock.runFor(100);
	await tapHint(page);
	await expect(page.getByTestId("drill-board")).not.toHaveAttribute(
		"data-hint-from",
		"",
	);
	await tapReset(page);
	await page.clock.runFor(100);
	// Still counting down from where it was: never back at the start.
	expect(await seconds()).toBeLessThanOrEqual(start - 3);
	await expect(page.getByTestId("drill-verdict")).toHaveCount(0);

	await page.clock.runFor(10_000);
	const verdict = page.getByTestId("drill-verdict");
	await expect(verdict).toHaveText("Not solved");
	await expect(page.getByTestId("review-moves")).toBeVisible();
	await page.clock.resume();
	// One Answer, saved at the wrong Try.
	await expect(page.getByTestId("session-progress")).toHaveAttribute(
		"data-answered",
		"1",
	);
	expect(errors).toEqual([]);
});

/** A Player with one Combination Drill and `focus`, on today's Session with the page clock installed. */
async function comboOnBoard(
	browser: import("@playwright/test").Browser,
	name: string,
	focus: "rushed" | "time_trouble",
) {
	const player = await seedCombinationPlayer(name, { copies: 1, focus });
	const page = await signedInPage(browser, player.email, "/");
	await page.setViewportSize({ width: 390, height: 844 });
	await page.clock.install();
	await page.goto("/session");
	await page.getByTestId("session-start").click();
	const { id } = await currentDrill(page);
	expect(player.drillIds).toContain(id);
	const mistake = await mistakeOf(id);
	const combination = await combinationOf(id);
	expect(combination?.length).toBeGreaterThanOrEqual(2);
	return { page, id, mistake, combination };
}

test("002 US6.11 combo.rushed-each-move: with Rushed Moves the board waits 5 seconds again after the opponent's reply in a Combination", async ({
	browser,
}) => {
	test.setTimeout(120_000);
	const { page, mistake, combination } = await comboOnBoard(
		browser,
		"rushedcombo",
		"rushed",
	);
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));
	const countdown = page.getByTestId("drill-countdown");
	await expect(countdown).toBeVisible();
	await pauseClock(page);
	await page.clock.runFor(5_100);
	await expect(countdown).toHaveCount(0);
	await playMove(page, await lineMoveNow(page, mistake, combination));
	// The reply comes after 400 ms; the wait starts once it is on the board.
	await page.clock.runFor(500);
	await expect(page.getByTestId("drill-prompt")).toContainText("next move");
	await expect(countdown).toHaveText("5");
	const fen = await boardFen(page);
	const move2 = await lineMoveNow(page, mistake, combination);
	await playMove(page, move2);
	expect(await boardFen(page)).toBe(fen);
	await page.clock.runFor(5_100);
	await expect(countdown).toHaveCount(0);
	await playMove(page, move2);
	await expect(page.getByTestId("drill-board")).not.toHaveAttribute(
		"data-fen",
		fen,
	);
	expect(errors).toEqual([]);
});

test("002 US6.12 combo.clock-whole: with Time Trouble one clock runs for the whole Combination, gains 10 seconds per later move, stands still during the reply, and at zero after a Solved first move ends graded Hard", async ({
	browser,
}) => {
	test.setTimeout(120_000);
	const { page, mistake, combination } = await comboOnBoard(
		browser,
		"clockcombo",
		"time_trouble",
	);
	const clock = page.getByTestId("drill-clock");
	await expect(clock).toBeVisible();
	await pauseClock(page);
	await expect(clock).toHaveText("0:10");
	await page.clock.runFor(3_000);
	await expect(clock).toHaveText("0:07");
	await playMove(page, await lineMoveNow(page, mistake, combination));
	// The reply is pending: the clock stands still.
	await page.clock.runFor(300);
	await expect(clock).toHaveText("0:07");
	await page.clock.runFor(200);
	await expect(page.getByTestId("drill-prompt")).toContainText("next move");
	// Move 2 adds its 10 seconds to what was left.
	await expect(clock).toHaveText("0:17");
	await page.clock.runFor(17_200);
	const verdict = page.getByTestId("drill-verdict");
	await expect(verdict).toHaveText("Not solved");
	await expect(page.getByTestId("drill-grade")).toHaveAttribute(
		"data-grade",
		"hard",
	);
	await expect(page.getByText("The clock ran out.")).toHaveCount(0);
});
