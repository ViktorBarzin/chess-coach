import { expect, type Page, test } from "@playwright/test";

import { app } from "../src/app.config";
import {
	answerAndNext,
	chesscomPlayer,
	collectErrors,
	currentDrill,
	engine,
	importPuzzles,
	linkFromHome,
	newPlayer,
	playerTurn,
} from "./fixtures";
import { deviceDrillKeys } from "./offline";

test.use({ viewport: { width: 390, height: 844 } });

test.beforeAll(async () => {
	await importPuzzles();
});

// Never leave the shared fake engine held for the next spec.
test.afterEach(async () => {
	await engine(false);
});

/** The Drill IDs of today's Session in order, with whether each is answered. */
async function items(
	page: Page,
): Promise<{ id: string; reason: string; answered: boolean }[]> {
	return page.getByTestId("session-item").evaluateAll((els) =>
		els.map((el) => ({
			id: el.getAttribute("data-drill-id") ?? "",
			reason: el.getAttribute("data-reason") ?? "",
			answered: el.getAttribute("data-answered") === "true",
		})),
	);
}

/** A new Player links a chess.com account while the engine is held, then opens the Session. */
async function firstRun(page: Page): Promise<void> {
	await engine(true);
	const username = await chesscomPlayer(6);
	await linkFromHome(page, username);
	await expect(page.getByTestId("backfill-imported")).toHaveText("6", {
		timeout: 30_000,
	});
	await page.goto("/session");
}

test("002 US4.1 firstrun.puzzle-session: before any Game is Analysed, the Backfill bar shows above a Session of Puzzle Drills", async ({
	browser,
}) => {
	test.setTimeout(120_000);
	const { page } = await newPlayer(browser, "firstrun", app.usersGroup);
	const errors = collectErrors(page);
	await firstRun(page);

	const backfill = page.getByTestId("backfill");
	await expect(backfill).toHaveAttribute("data-state", "running");
	await expect(
		page.getByRole("progressbar", { name: "Games analysed" }),
	).toHaveAttribute("aria-valuenow", "0");
	await expect(page.getByTestId("backfill-analysed")).toHaveText("0");
	// The Backfill bar comes before the Session on the page.
	const bar = await backfill.boundingBox();
	const start = await page.getByTestId("session-start").boundingBox();
	expect(bar && start && bar.y < start.y).toBe(true);

	const plan = await items(page);
	expect(plan.length).toBeGreaterThan(0);
	for (const item of plan) expect(item.id).toMatch(/^p:/);
	await page.getByTestId("session-start").click();
	const { id } = await currentDrill(page);
	expect(id).toMatch(/^p:/);
	await expect(page.getByTestId("drill-board")).toBeVisible();
	expect(errors).toEqual([]);
});

test("002 US4.2 firstrun.mistakes-join: a Game that finishes Analysis mid-Session adds its Mistake Drills after the current Drill once it ends, without a reload", async ({
	browser,
}) => {
	test.setTimeout(180_000);
	const { page, playerId } = await newPlayer(browser, "joiner", app.usersGroup);
	const errors = collectErrors(page);
	await firstRun(page);
	await page.getByTestId("session-start").click();
	await answerAndNext(page);
	const current = await currentDrill(page);
	expect(current.id).toMatch(/^p:/);
	// Marks the document: a reload would drop it.
	await page.evaluate(() => {
		(window as unknown as { stayed: boolean }).stayed = true;
	});

	await engine(false);
	// The device has the analysed Game.
	await expect
		.poll(
			async () =>
				(await deviceDrillKeys(page, playerId)).some((k) =>
					String(k).includes("m:"),
				),
			{ timeout: 120_000 },
		)
		.toBe(true);
	// The page's own view of the device follows its store.
	await page.waitForTimeout(3_000);
	// The Drill on the board stays, and so does the list, until it ends
	// (`session.changes-between-drills`).
	expect(await currentDrill(page)).toEqual(current);
	await answerAndNext(page);

	// Then the new Mistake Drills follow the Drill that was on the board.
	expect((await currentDrill(page)).id).toMatch(/^m:/);
	const plan = await items(page);
	const at = plan.findIndex(
		(i) => i.id === current.id && i.reason === current.reason,
	);
	const firstMistake = plan.findIndex((i) => i.id.startsWith("m:"));
	expect(at).toBeGreaterThanOrEqual(0);
	expect(firstMistake).toBe(at + 1);
	expect(plan.slice(0, at + 1).every((i) => i.answered)).toBe(true);
	expect(
		await page.evaluate(
			() => (window as unknown as { stayed?: boolean }).stayed,
		),
	).toBe(true);
	expect(errors).toEqual([]);
});

test("002 US8.6 session.changes-between-drills: while a Drill is on the board, a finished Analysis and another tab answering that Drill change neither the Drill, its moves, its count nor the list until it ends", async ({
	browser,
}) => {
	test.setTimeout(240_000);
	const { page, playerId } = await newPlayer(
		browser,
		"holdplan",
		app.usersGroup,
	);
	const errors = collectErrors(page);
	await firstRun(page);
	await page.getByTestId("session-start").click();
	const current = await currentDrill(page);
	expect(current.id).toMatch(/^p:/);
	const board = page.getByTestId("drill-board");
	await playerTurn(page);
	const fen = (await board.getAttribute("data-fen")) ?? "";
	const plan = await items(page);
	const count = await page.getByTestId("session-count").textContent();
	const progress = await page
		.getByTestId("session-progress")
		.getAttribute("data-answered");

	// A second tab on the same device answers the Drill on the board.
	const other = await page.context().newPage();
	await other.setViewportSize({ width: 390, height: 844 });
	await other.goto("/session");
	await other.getByTestId("session-start").click();
	expect(await currentDrill(other)).toEqual(current);
	await answerAndNext(other);
	// The fake engine finishes a Game: Mistake Drills join the Session.
	await engine(false);
	await expect
		.poll(
			async () =>
				(await deviceDrillKeys(page, playerId)).some((k) =>
					String(k).includes("m:"),
				),
			{ timeout: 120_000 },
		)
		.toBe(true);
	// The page's own view of the device follows its store.
	await page.waitForTimeout(3_000);
	await page.waitForTimeout(5_000);

	// The first tab still shows the Drill as it was.
	expect(await currentDrill(page)).toEqual(current);
	await expect(board).toHaveAttribute("data-fen", fen);
	expect(await page.getByTestId("session-count").textContent()).toBe(count);
	await expect(page.getByTestId("session-progress")).toHaveAttribute(
		"data-answered",
		progress ?? "",
	);
	expect(await items(page)).toEqual(plan);
	await expect(page.getByTestId("drill-verdict")).toHaveCount(0);

	// Once it ends, Next takes the newest list: the Mistakes are in it.
	await answerAndNext(page);
	await expect
		.poll(async () => (await items(page)).some((i) => i.id.startsWith("m:")))
		.toBe(true);
	await other.close();
	expect(errors).toEqual([]);
});
