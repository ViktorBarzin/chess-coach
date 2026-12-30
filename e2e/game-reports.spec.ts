/**
 * Spec 005 Game Reports in a real browser against the e2e stack: the tap
 * on "Check for new Games" through the fake chess.com, the fake engine and
 * derive to the list, the report and one notification (US1, US2, US3.4,
 * US5); the Game Report and "Train this Game" on a seeded Player (US3,
 * US4); the list, a report and training with no connection (US6); and the
 * one-screen checks at 390 by 844 (`list.fits-screen`,
 * `outcome.report-one-screen`).
 */
import {
	type Browser,
	type BrowserContext,
	expect,
	type Page,
	test,
} from "@playwright/test";

import { app } from "../src/app.config";
import {
	analysisProgress,
	answerAndNext,
	checkRequested,
	chesscomBackoff,
	chesscomPlayer,
	chesscomRequests,
	collectErrors,
	engine,
	importChecks,
	linkFromHome,
	mistakeOf,
	newChesscomGames,
	newPlayer,
	pushesTo,
	pushSubscribe,
	signedInPage,
} from "./fixtures";
import {
	newDevice,
	type OfflinePlayer,
	offlinePlayer,
	READY_MS,
	SEED_MS,
	SYNC_MS,
	serverLog,
	signInOn,
	untilReady,
} from "./offline";

const PHONE = { width: 390, height: 844 } as const;
const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/** A seeded Player signed in on a new 390 by 844 page at `path`. */
async function seededPage(
	browser: Browser,
	name: string,
	o: Parameters<typeof offlinePlayer>[1],
	path = "/",
): Promise<{ page: Page; player: OfflinePlayer; errors: string[] }> {
	const player = await offlinePlayer(name, { puzzles: false, ...o });
	const page = await signedInPage(browser, player.email, path);
	await page.setViewportSize(PHONE);
	const errors = collectErrors(page);
	return { page, player, errors };
}

/** `outcome.one-screen`: the document scrolls no further than the viewport. */
async function expectOneScreen(page: Page): Promise<void> {
	const { scroll, inner } = await page.evaluate(() => ({
		scroll: document.scrollingElement?.scrollHeight ?? 0,
		inner: window.innerHeight,
	}));
	expect(scroll).toBeLessThanOrEqual(inner);
	const panel = await page
		.getByTestId("page-panel")
		.evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight }));
	expect(panel.scroll).toBeLessThanOrEqual(panel.client + 1);
}

function row(page: Page, gameId: string) {
	return page.locator(`[data-testid="game-row"][data-game="${gameId}"]`);
}

test.describe("a tap on Check for new Games", () => {
	test.describe.configure({ mode: "serial", timeout: SEED_MS + 120_000 });

	let page: Page;
	let player: OfflinePlayer;
	let errors: string[];
	let endpoint: string;
	let gameId: string;

	test.beforeAll(async ({ browser }) => {
		test.setTimeout(SEED_MS + 60_000);
		({ page, player, errors } = await seededPage(browser, "gamecheck", {
			games: 12,
			mistakesPerGame: 2,
			answers: 0,
		}));
		// A device of the Player that reminders subscribed (005 push.default-on).
		endpoint = await pushSubscribe(player.playerId);
		await expect(page.getByTestId("game-row").first()).toBeVisible({
			timeout: 60_000,
		});
	});

	test.afterAll(async () => {
		await engine(false);
		await page?.context().close();
	});

	test("005 US1.1 check.button: a tap looks at chess.com at once, says it is checking within 1 s, and the new Game shows in the list as Waiting", async () => {
		// The engine holds the new Game in the queue, so it stays Waiting.
		await engine(true);
		const added = await newChesscomGames(
			player.username,
			player.playerId,
			1,
			false,
		);
		gameId = added.gameIds[0] ?? "";
		const status = page.getByTestId("check-status");
		await expect(status).not.toHaveAttribute("data-state", "checking");
		const before = (await chesscomRequests()).length;

		await page.getByTestId("check-button").click();
		// outcome.check-feedback-1s
		await expect(status).toHaveAttribute("data-state", "checking", {
			timeout: 1_000,
		});
		// outcome.check-finds-in-30s
		await expect(row(page, gameId)).toBeVisible({ timeout: 30_000 });
		await expect(row(page, gameId)).toHaveAttribute("data-state", "waiting");
		await expect(row(page, gameId).getByTestId("game-row-state")).toHaveText(
			/^Waiting/,
		);
		// The newest Game is the first row.
		await expect(page.getByTestId("game-row").first()).toHaveAttribute(
			"data-game",
			gameId,
		);
		await expect(status).toHaveText(
			/^Checked (just now|1 min ago), 1 new Game, 1 analysing\.$/,
			{ timeout: 30_000 },
		);
		const [check] = await importChecks(player.username);
		expect(check?.startedBy).toBe("player");
		expect(check?.gameIds).toEqual([gameId]);
		expect((await chesscomRequests()).length).toBeGreaterThan(before);
	});

	test("005 US1.3 check.cooldown: right after the tap the button is disabled and says when it can be used again", async () => {
		const button = page.getByTestId("check-button");
		await expect(button).toBeDisabled();
		await expect(button).toHaveText(/^Check again in \d+ s$/);
	});

	test("005 US2.2 list.row: a Game being Analysed says so with about how many minutes are left, on its row and its report", async () => {
		// The engine claimed it and searched 10 positions in 30 s.
		await analysisProgress(gameId, "running", 10, 30);
		// The staged state reaches the device on its next pull; a reload pulls now.
		await page.reload();
		const state = row(page, gameId).getByTestId("game-row-state");
		await expect(state).toHaveText(/^Analysing, about \d+ min left$/, {
			timeout: SYNC_MS,
		});
		await row(page, gameId).click();
		await expect(page).toHaveURL(new RegExp(`/games/${gameId}$`));
		await expect(page.getByTestId("report-state")).toHaveText(
			/^Analysing, about \d+ min left\.$/,
		);
		await expect(page.getByTestId("report-pending")).toBeVisible();
		await page.goBack();
		await expect(row(page, gameId)).toBeVisible();
	});

	test("005 US2.3 list.live: when the Analysis finishes, the row and an open report change to Analysed with no reload", async () => {
		const report = await page.context().newPage();
		await report.setViewportSize(PHONE);
		await report.goto(`/games/${gameId}`);
		await expect(report.getByTestId("report")).toHaveAttribute(
			"data-state",
			"analysing",
		);
		// US3.4 report.pending: the moves are on the board before the Analysis.
		await report.getByTestId("report-end").click();
		await expect(report.getByTestId("report-board")).not.toHaveAttribute(
			"data-fen",
			START_FEN,
		);
		const url = page.url();

		await engine(false);
		await expect(row(page, gameId)).toHaveAttribute("data-state", "analysed", {
			timeout: 120_000,
		});
		await expect(row(page, gameId).getByTestId("game-row-state")).toHaveText(
			/^(No Mistakes|\d+ Mistakes?)$/,
		);
		await expect(report.getByTestId("report")).toHaveAttribute(
			"data-state",
			"analysed",
			{ timeout: 30_000 },
		);
		// A new Game is searched at the new-Game budget: no quick note.
		await expect(report.getByTestId("report-state")).toHaveText("Analysed.");
		expect(page.url()).toBe(url);
		await report.close();
		await expect(page.getByTestId("check-status")).toHaveText(
			/, 1 new Game\.$/,
			{ timeout: 30_000 },
		);
	});

	test("005 US5.1 push.after-check: one notification once the check's Game is Analysed, naming 1 Game and its Mistakes", async () => {
		await expect
			.poll(async () => (await pushesTo(endpoint)).length, { timeout: 60_000 })
			.toBe(1);
		const [push] = await pushesTo(endpoint);
		expect(push?.payload.kind).toBe("games");
		expect(push?.payload.body).toMatch(
			/^1 Game analysed: (no Mistakes|1 Mistake|\d+ Mistakes)$/,
		);
		expect(push?.payload.url).toBe(`/games/${gameId}`);
		// push.once: the jobs pod derives again on its next run; no second push.
		await page.waitForTimeout(5_000);
		expect(await pushesTo(endpoint)).toHaveLength(1);
	});

	test("005 US5.2 push.opens: the notification's url opens that Game's Game Report", async () => {
		const [push] = await pushesTo(endpoint);
		await page.goto(push?.payload.url ?? "/");
		await expect(page.getByTestId("report")).toHaveAttribute(
			"data-game",
			gameId,
		);
		await expect(page.getByTestId("tab-home")).toHaveAttribute(
			"aria-current",
			"page",
		);
		expect(errors).toEqual([]);
	});

	test("005 US1.5 check.respects-backoff: while chess.com asks the app to wait, a tap sends nothing to chess.com and the line says when the next check runs", async () => {
		await checkRequested(player.playerId, player.username, null);
		try {
			await chesscomBackoff(300);
			await page.goto("/");
			const button = page.getByTestId("check-button");
			await expect(button).toBeEnabled({ timeout: 30_000 });
			const before = (await chesscomRequests()).length;
			await button.click();
			await expect(page.getByTestId("check-status")).toContainText(
				/chess\.com asked the app to wait; the next check runs at \d\d:\d\d\./,
			);
			await page.waitForTimeout(3_000);
			expect((await chesscomRequests()).length).toBe(before);
		} finally {
			await chesscomBackoff(0);
		}
	});
});

test.describe("a Game Report and Train this Game", () => {
	test.describe.configure({ mode: "serial", timeout: SEED_MS + 120_000 });

	let page: Page;
	let player: OfflinePlayer;
	let errors: string[];
	let gameId: string;

	test.beforeAll(async ({ browser }) => {
		test.setTimeout(SEED_MS + 60_000);
		({ page, player, errors } = await seededPage(browser, "gamereport", {
			games: 12,
			mistakesPerGame: 3,
			answers: 0,
			focus: "rushed",
		}));
		const first = page.getByTestId("game-row").first();
		await expect(first).toBeVisible({ timeout: 60_000 });
		gameId = (await first.getAttribute("data-game")) ?? "";
	});

	test.afterAll(async () => {
		await page?.context().close();
	});

	test("005 US3.1 report.board: a Game Report opens from its row on the start position, with Back and Forward and the Mistakes in move order", async () => {
		await row(page, gameId).click();
		await expect(page).toHaveURL(new RegExp(`/games/${gameId}$`));
		const board = page.getByTestId("report-board");
		await expect(board).toHaveAttribute("data-fen", START_FEN);
		await expect(page.getByTestId("report-back")).toBeDisabled();
		await page.getByTestId("report-forward").click();
		await expect(board).toHaveAttribute("data-ply", "1");
		await expect(page.getByTestId("report-move")).toHaveText(/^1\. \S+$/);
		await page.getByTestId("report-back").click();
		await expect(board).toHaveAttribute("data-ply", "0");
		const plies = (
			await page
				.getByTestId("report-mistake-item")
				.evaluateAll((els) =>
					els.map((e) => Number(e.getAttribute("data-ply"))),
				)
		).filter((n) => !Number.isNaN(n));
		expect(plies.length).toBeGreaterThan(0);
		expect(plies).toEqual([...plies].sort((a, b) => a - b));
		await expectOneScreen(page);
	});

	test("005 US3.2 report.mistakes: tapping a Mistake shows the position before it, the move played, the best move and the win chance it lost", async () => {
		const item = page.getByTestId("report-mistake-item").nth(1);
		const ply = Number(await item.getAttribute("data-ply"));
		const mistake = await mistakeOf(`m:${gameId}:${ply}`);
		await item.click();
		const board = page.getByTestId("report-board");
		await expect(board).toHaveAttribute("data-ply", String(ply));
		await expect(board).toHaveAttribute("data-fen", mistake.fen);
		await expect(page.getByTestId("report-played")).toHaveText(/\?$/);
		await expect(page.getByTestId("report-best")).not.toBeEmpty();
		await expect(page.getByTestId("report-loss")).toHaveText(/^-\d+\.\d$/);
		// Stepping one move on leaves the Mistake.
		await page.getByTestId("report-forward").click();
		await expect(page.getByTestId("report-played")).toHaveCount(0);
	});

	test("005 US3.3 report.weakness-summary: with 10 or more Analysed Games each area shows this Game's cost and the average per Game", async () => {
		await page.getByRole("tab", { name: "Areas" }).click();
		await expect(page.getByTestId("game-weakness-row")).toHaveCount(6);
		await expect(page.getByTestId("average-cost")).toHaveCount(6);
		await expect(page.getByTestId("game-weakness-basis")).toContainText(
			"over your last 12 Analysed Games",
		);
		await page.getByRole("tab", { name: /^Mistakes/ }).click();
	});

	test("005 US3.5 report.quick-note: a Backfill Game, Analysed at the fast budget, says it had a quick analysis", async () => {
		await expect(page.getByTestId("report-state")).toHaveText(
			"Quick analysis: it can miss some Mistakes.",
		);
	});

	/** The Game's Mistake Drills in move order, and the server's Answers before training. */
	let drillIds: string[] = [];
	let answersBefore = 0;

	test("005 US4.1 train.game: Train this Game plays the Game's ready Mistake Drills in move order", async () => {
		const plies = await page
			.getByTestId("report-mistake-item")
			.evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-ply"))));
		drillIds = plies.map((p) => `m:${gameId}:${p}`);
		answersBefore = (await serverLog(player.playerId)).byKind.answer ?? 0;
		await page.getByTestId("report-train").click();
		await expect(page).toHaveURL(new RegExp(`/games/${gameId}/train$`));
		await expect(page.getByTestId("train-count")).toHaveText(
			`Drill 1 of ${drillIds.length}`,
		);
		const played: string[] = [];
		for (const _ of drillIds) played.push(await answerAndNext(page));
		expect(played).toEqual(drillIds);
		await expect(page).toHaveURL(new RegExp(`/games/${gameId}$`));
		expect(errors).toEqual([]);
	});

	test("005 US4.2 train.plain: under a Rushed Moves Focus there is no wait and no clock, and the board takes the first move at once", async () => {
		await page.getByTestId("report-train").click();
		await expect(page.getByTestId("drill-board")).toBeVisible();
		await expect(page.getByTestId("drill-countdown")).toHaveCount(0);
		await expect(page.getByTestId("drill-clock")).toHaveCount(0);
		// Answered a minute ago, so not due: it plays all the same.
		expect(await answerAndNext(page)).toBe(drillIds[0]);
		await expect(page.getByTestId("drill-countdown")).toHaveCount(0);
		await expect(page.getByTestId("drill-clock")).toHaveCount(0);
	});

	test("005 US4.3 train.answers-count: every Answer, the not-due Drill's too, reaches the server's log like any other", async () => {
		await expect
			.poll(async () => (await serverLog(player.playerId)).byKind.answer ?? 0, {
				timeout: SYNC_MS + 30_000,
			})
			.toBe(answersBefore + drillIds.length + 1);
	});

	test("005 US4.4 train.returns: after the last Drill's Review the Player is back on the Game Report", async () => {
		for (const _ of drillIds.slice(1)) await answerAndNext(page);
		await expect(page).toHaveURL(new RegExp(`/games/${gameId}$`));
		await expect(page.getByTestId("report")).toHaveAttribute(
			"data-game",
			gameId,
		);
		expect(errors).toEqual([]);
	});
});

test.describe("the list at 390 by 844", () => {
	test.describe.configure({ timeout: SEED_MS + 120_000 });

	test("005 US2.1 list.recent: the 20 newest Games show newest first, Show more adds the rest, and the home page stays one screen", async ({
		browser,
	}) => {
		const { page, errors } = await seededPage(browser, "gamelist", {
			games: 25,
			mistakesPerGame: 2,
			answers: 0,
		});
		const rows = page.getByTestId("game-row");
		await expect(rows.first()).toBeVisible({ timeout: 60_000 });
		await expect(rows).toHaveCount(20);
		await expect(page.getByTestId("game-list")).toHaveAttribute(
			"data-total",
			"25",
		);
		await expectOneScreen(page);
		await page.getByTestId("game-list-more").click();
		await expect(rows).toHaveCount(25);
		await expect(page.getByTestId("game-list-more")).toHaveCount(0);
		await expectOneScreen(page);
		for (const r of await rows.all())
			await expect(r).toHaveAttribute("data-state", "analysed");
		expect(errors).toEqual([]);
		await page.context().close();
	});
});

test("005 US2.4 list.with-backfill: while the Backfill runs its progress shows above the list, which holds the Games imported so far", async ({
	browser,
}) => {
	test.setTimeout(120_000);
	const username = await chesscomPlayer(30);
	const { page } = await newPlayer(browser, "gamebackfill", app.usersGroup);
	const errors = collectErrors(page);
	// The engine holds every Game, so the Backfill is still running when looked at.
	await engine(true);
	try {
		await linkFromHome(page, username);
		const backfill = page.getByTestId("backfill");
		await expect(backfill).toHaveAttribute("data-state", "running");
		await expect(page.getByTestId("backfill-imported")).toHaveText("30", {
			timeout: 30_000,
		});
		const rows = page.getByTestId("game-row");
		await expect(rows).toHaveCount(20, { timeout: SYNC_MS });
		await expect(rows.first()).toHaveAttribute("data-state", "waiting");
		const above = await backfill.boundingBox();
		const list = await page.getByTestId("game-list").boundingBox();
		expect((above?.y ?? 0) + (above?.height ?? 0)).toBeLessThanOrEqual(
			list?.y ?? 0,
		);
		await expectOneScreen(page);
	} finally {
		await engine(false);
	}
	expect(errors).toEqual([]);
	await page.context().close();
});

test.describe("reports with no connection", () => {
	test.describe.configure({ mode: "serial", timeout: SEED_MS + READY_MS });

	let context: BrowserContext;
	let page: Page;
	let player: OfflinePlayer;

	test.beforeAll(async ({ browser }, testInfo) => {
		test.setTimeout(SEED_MS + READY_MS);
		// No sample puzzles: the pool is shared with the specs that train on
		// the hand-made ones (seed-offline.ts, `puzzles`).
		player = await offlinePlayer("gameoffline", {
			puzzles: false,
			games: 12,
			mistakesPerGame: 2,
			answers: 0,
		});
		context = await newDevice(browser);
		page = await signInOn(context, testInfo, player.email, "/");
		await untilReady(page);
		await context.setOffline(true);
	});

	test.afterAll(async () => {
		await context?.close();
	});

	test("005 US6.1 offline.reports: with no connection the list and a Game Report show from the device, with the last sync, and only the button is disabled", async () => {
		await page.goto("/");
		const first = page.getByTestId("game-row").first();
		await expect(first).toBeVisible({ timeout: 30_000 });
		await expect(page.getByTestId("last-sync")).toHaveText(/^Last synced /);
		// 005 US1.4 check.offline
		await expect(page.getByTestId("check-button")).toBeDisabled();
		await expect(page.getByTestId("check-status")).toHaveText(
			"Checking for new Games needs a connection.",
		);
		await first.click();
		await expect(page.getByTestId("report")).toHaveAttribute(
			"data-state",
			"analysed",
		);
		await expect(page.getByTestId("last-sync")).toHaveText(/^Last synced /);
		await page.getByTestId("report-end").click();
		await expect(page.getByTestId("report-board")).not.toHaveAttribute(
			"data-fen",
			START_FEN,
		);
	});

	test("005 US6.2 offline.reports: Train this Game plays with no connection and its Answers reach the server once it is back", async () => {
		const before = (await serverLog(player.playerId)).byKind.answer ?? 0;
		await page.getByTestId("report-train").click();
		// The count is empty until the Drills load from the device.
		await expect(page.getByTestId("train-count")).toHaveText(/of \d+$/);
		const total = Number(
			/of (\d+)$/.exec(await page.getByTestId("train-count").innerText())?.[1],
		);
		expect(total).toBeGreaterThan(0);
		for (let i = 0; i < total; i++) await answerAndNext(page);
		await expect(page.getByTestId("report")).toBeVisible();
		expect((await serverLog(player.playerId)).byKind.answer ?? 0).toBe(before);
		await context.setOffline(false);
		await expect
			.poll(async () => (await serverLog(player.playerId)).byKind.answer ?? 0, {
				timeout: SYNC_MS + 30_000,
			})
			.toBe(before + total);
	});
});

test("005 US1.4 check.offline: a Player with no connection sees the button disabled with a note", async ({
	browser,
}) => {
	test.setTimeout(SEED_MS + 60_000);
	const { page } = await seededPage(browser, "gamecheckoffline", {
		games: 1,
		answers: 0,
	});
	await expect(page.getByTestId("check-button")).toBeEnabled({
		timeout: 30_000,
	});
	await page.context().setOffline(true);
	await page.evaluate(() => window.dispatchEvent(new Event("offline")));
	await expect(page.getByTestId("check-button")).toBeDisabled();
	await expect(page.getByTestId("check-status")).toHaveText(
		"Checking for new Games needs a connection.",
	);
	await page.context().close();
});
