import {
	type Browser,
	expect,
	type Locator,
	type Page,
	test,
} from "@playwright/test";

import {
	boardFen,
	collectErrors,
	combinationOf,
	currentDrill,
	endDrill,
	lineMoveNow,
	mistakeOf,
	playerTurn,
	playMove,
	seedCombinationPlayer,
	signedInPage,
	tapHint,
	wrongMoveOf,
} from "./fixtures";

/**
 * Spec 002 US8 on the Train page at the phone viewport the layout was drawn
 * for (`outcome.one-screen`, `outcome.no-layout-shift`).
 */
test.use({ viewport: { width: 390, height: 844 } });

/** Counts every layout shift and every "Loading" text the page ever shows. */
const WATCH = () => {
	const w = window as unknown as { __shift: number; __loading: string[] };
	w.__shift = 0;
	w.__loading = [];
	new PerformanceObserver((list) => {
		for (const entry of list.getEntries())
			w.__shift += (entry as unknown as { value: number }).value;
	}).observe({ type: "layout-shift", buffered: true });
	const look = () => {
		const text = document.body?.innerText ?? "";
		if (/Loading/.test(text)) w.__loading.push(text.slice(0, 200));
	};
	new MutationObserver(look).observe(document, {
		subtree: true,
		childList: true,
		characterData: true,
	});
};

async function shift(page: Page): Promise<number> {
	return page.evaluate(
		() => (window as unknown as { __shift: number }).__shift,
	);
}

async function resetShift(page: Page): Promise<void> {
	await page.evaluate(() => {
		(window as unknown as { __shift: number }).__shift = 0;
	});
}

async function loadingSeen(page: Page): Promise<string[]> {
	return page.evaluate(
		() => (window as unknown as { __loading: string[] }).__loading,
	);
}

/** `layout.no-scroll`: the page's scroll height fits the viewport. */
async function expectOneScreen(page: Page, state: string): Promise<void> {
	// E2E_SHOTS=<dir> keeps a picture of each state for a person to look at.
	const shots = process.env.E2E_SHOTS;
	if (shots)
		await page.screenshot({
			path: `${shots}/train-${state.replace(/\W+/g, "-")}.png`,
		});
	const { scroll, inner } = await page.evaluate(() => ({
		scroll: Math.max(
			document.documentElement.scrollHeight,
			document.body.scrollHeight,
		),
		inner: window.innerHeight,
	}));
	expect(scroll, `${state}: scroll height`).toBeLessThanOrEqual(inner);
}

async function rect(locator: Locator) {
	const box = await locator.boundingBox();
	if (!box) throw new Error("not on screen");
	return box;
}

/** The row of actions: Hint, Reset, Show answer, or the Review's Back, Replay, Forward. */
function row(page: Page): Locator {
	return page
		.getByTestId("drill-row")
		.or(page.getByTestId("review-back").locator(".."));
}

/** A Combination Player on today's Session, the page watched from its first load. */
async function onSession(browser: Browser, name: string, copies: number) {
	const player = await seedCombinationPlayer(name, { copies });
	const page = await signedInPage(browser, player.email, "/");
	await page.setViewportSize({ width: 390, height: 844 });
	await page.addInitScript(WATCH);
	await page.goto("/session");
	const errors = collectErrors(page);
	await expect(page.getByTestId("session-start")).toBeVisible({
		timeout: 30_000,
	});
	return { page, errors };
}

test("002 US8.1 layout.no-scroll outcome.one-screen: the Train page fits 390 by 844 at its start, in a Drill, in the Review, with the list open and when done", async ({
	browser,
}) => {
	test.setTimeout(180_000);
	const { page, errors } = await onSession(browser, "layoutfit", 1);
	await expectOneScreen(page, "start");
	await page.getByTestId("session-start").click();
	await playerTurn(page);
	await expectOneScreen(page, "Drill");
	await page.getByTestId("drill-show-answer").click();
	await expect(page.getByTestId("drill-verdict")).toBeVisible();
	await expectOneScreen(page, "Review");
	// The list of today's Drills folds away and scrolls inside itself.
	await page.getByTestId("session-list-toggle").click();
	await expect(page.getByTestId("session-item").first()).toBeVisible();
	await expectOneScreen(page, "list open");
	await page.getByTestId("session-list-toggle").click();
	// The rest of the Session, its retry included, ends by Show answer.
	const done = page.getByTestId("session-done");
	for (let i = 0; i < 20; i++) {
		await page.getByTestId("drill-next").click();
		await expect(done.or(page.getByTestId("drill-prompt"))).toBeVisible({
			timeout: 30_000,
		});
		if (await done.isVisible()) break;
		await endDrill(page);
	}
	await expect(done).toBeVisible();
	await expectOneScreen(page, "done");
	expect(errors).toEqual([]);
});

test("002 US8.3 layout.drill-arrangement layout.actions-reachable: the prompt is above the board, the status line below it, then one row of Hint, Reset and Show answer, each a 44 px target on screen; the Review's row and Next too", async ({
	browser,
}) => {
	test.setTimeout(180_000);
	const { page, errors } = await onSession(browser, "layoutorder", 1);
	await page.getByTestId("session-start").click();
	await playerTurn(page);
	const prompt = await rect(page.getByTestId("drill-prompt"));
	const board = await rect(page.getByTestId("drill-board"));
	const status = await rect(page.getByTestId("drill-status"));
	const actions = await rect(page.getByTestId("drill-row"));
	expect(prompt.y + prompt.height).toBeLessThanOrEqual(board.y + 1);
	expect(board.y + board.height).toBeLessThanOrEqual(status.y + 1);
	expect(status.y + status.height).toBeLessThanOrEqual(actions.y + 1);
	expect(actions.y + actions.height).toBeLessThanOrEqual(844);
	expect(board.width).toBeGreaterThan(300);
	for (const testId of ["drill-hint", "drill-reset", "drill-show-answer"]) {
		const button = await rect(page.getByTestId(testId));
		expect(button.height, testId).toBeGreaterThanOrEqual(44);
		expect(button.width, testId).toBeGreaterThanOrEqual(44);
		expect(Math.abs(button.y - actions.y), testId).toBeLessThanOrEqual(1);
		await expect(page.getByTestId(testId)).toBeInViewport({ ratio: 1 });
	}
	await page.getByTestId("drill-show-answer").click();
	await expect(page.getByTestId("drill-verdict")).toBeVisible();
	for (const testId of [
		"review-back",
		"review-replay",
		"review-forward",
		"drill-next",
	]) {
		const button = await rect(page.getByTestId(testId));
		expect(button.height, testId).toBeGreaterThanOrEqual(44);
		await expect(page.getByTestId(testId)).toBeInViewport({ ratio: 1 });
	}
	expect(errors).toEqual([]);
});

test("002 US8.4 layout.no-shift outcome.no-layout-shift: through a wrong Try, a Hint, the verdict and the Review the board and the row stay put and nothing shifts", async ({
	browser,
}) => {
	test.setTimeout(180_000);
	const { page, errors } = await onSession(browser, "layoutshift", 1);
	await page.getByTestId("session-start").click();
	const { id } = await currentDrill(page);
	const mistake = await mistakeOf(id);
	const combination = await combinationOf(id);
	const board = page.getByTestId("drill-board");
	await playerTurn(page);
	await resetShift(page);
	const body = page.getByTestId("page-body");
	const body0 = await rect(body);
	const board0 = await rect(board);
	const row0 = await rect(row(page));
	const same = async (state: string) => {
		// The page body is the AppShell's: its header must not change height.
		expect(await rect(body), `${state}: page body`).toEqual(body0);
		expect(await rect(board), `${state}: board`).toEqual(board0);
		expect(await rect(row(page)), `${state}: row`).toEqual(row0);
	};
	await playMove(page, wrongMoveOf(mistake));
	await expect(page.getByTestId("drill-try-message")).toBeVisible();
	await same("wrong Try");
	await tapHint(page);
	await expect(board).not.toHaveAttribute("data-hint-from", "");
	await same("Hint");
	// The right move after a wrong first Try: no Combination, the Review opens.
	const before = await boardFen(page);
	await playMove(page, await lineMoveNow(page, mistake, combination));
	await expect(page.getByTestId("drill-verdict")).toBeVisible();
	expect(await boardFen(page)).not.toBe(before);
	await same("verdict and Review");
	await page.getByTestId("review-back").click();
	await same("Review, Back");
	expect(await shift(page)).toBe(0);
	expect(errors).toEqual([]);
});

test("002 US8.5 layout.placeholders layout.no-shift: Next keeps the board in place for the next Drill, its moves and replies, with no Loading text and no shift", async ({
	browser,
}) => {
	test.setTimeout(180_000);
	const { page, errors } = await onSession(browser, "layoutnext", 2);
	await page.getByTestId("session-start").click();
	const board = page.getByTestId("drill-board");
	await playerTurn(page);
	await resetShift(page);
	const body0 = await rect(page.getByTestId("page-body"));
	const board0 = await rect(board);
	const row0 = await rect(row(page));
	await page.getByTestId("drill-show-answer").click();
	await expect(page.getByTestId("drill-verdict")).toBeVisible();
	await page.getByTestId("drill-next").click();
	await expect(page.getByTestId("drill-verdict")).toHaveCount(0);
	await playerTurn(page);
	expect(await rect(page.getByTestId("page-body")), "page body").toEqual(body0);
	expect(await rect(board)).toEqual(board0);
	expect(await rect(row(page))).toEqual(row0);
	// A move on the next Drill's line, and the reply.
	const second = await currentDrill(page);
	const mistake = await mistakeOf(second.id);
	await playMove(
		page,
		await lineMoveNow(page, mistake, await combinationOf(second.id)),
	);
	await expect(page.getByTestId("drill-move-count")).toHaveText(/Move 2 of/, {
		timeout: 20_000,
	});
	expect(await rect(board)).toEqual(board0);
	expect(await rect(row(page))).toEqual(row0);
	expect(await shift(page)).toBe(0);
	expect(await loadingSeen(page)).toEqual([]);
	expect(errors).toEqual([]);
});
