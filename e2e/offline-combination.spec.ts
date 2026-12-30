import { expect, type Request, test } from "@playwright/test";

import { COMBO_FIXTURE } from "../scripts/combination-fixture";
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
} from "./fixtures";
import {
	ENGINE_MS,
	newDevice,
	READY_MS,
	signInOn,
	startSession,
	untilReady,
} from "./offline";

test.use({ viewport: { width: 390, height: 844 } });

test("004 US1.6 mirror.combination: with no connection, a Combination on the engine line and then off it is judged, answered and reviewed on the device, with no request leaving the page", async ({
	browser,
}, testInfo) => {
	test.setTimeout(READY_MS + 240_000);
	const player = await seedCombinationPlayer("offcombo", { copies: 2 });
	const context = await newDevice(browser);
	const page = await signInOn(context, testInfo, player.email);
	const errors = collectErrors(page);
	await untilReady(page);
	await context.setOffline(true);
	// A request the service worker answers stays on the device (the engine's
	// files are precached, 004 `mirror.engine`); any other one leaves it.
	const requests: string[] = [];
	const finished = async (r: Request) => {
		const response = await r.response();
		if (r.url().startsWith("http") && !response?.fromServiceWorker())
			requests.push(`${r.method()} ${r.url()}`);
	};
	const failed = (r: Request) => {
		if (r.url().startsWith("http"))
			requests.push(`${r.method()} ${r.url()} (failed)`);
	};
	page.on("requestfinished", finished);
	page.on("requestfailed", failed);

	await startSession(page);
	const { id } = await currentDrill(page);
	expect(player.drillIds).toContain(id);
	// The device holds the Mistake's checks (`mirror.combination`).
	const mistake = await mistakeOf(id);
	const combination = await combinationOf(id);
	expect(combination?.length).toBe(3);
	const board = page.getByTestId("drill-board");

	// Move 1 on the line: the stored reply.
	await playerTurn(page);
	await playMove(page, await lineMoveNow(page, mistake, combination));
	await expect(page.getByTestId("drill-move-count")).toHaveText(/Move 2 of 3/, {
		timeout: 20_000,
	});
	await expect(board).toHaveAttribute(
		"data-last-move",
		combination?.steps[0]?.reply ?? "",
	);
	// Move 2 off the line: the device engine replies.
	await playerTurn(page);
	const before = await boardFen(page);
	await playMove(page, COMBO_FIXTURE.altMove2);
	await expect
		.poll(() => boardFen(page), { timeout: ENGINE_MS })
		.not.toBe(before);
	await expect(page.getByTestId("drill-try-message")).toHaveCount(0);
	await expect(page.getByTestId("drill-move-count")).toHaveText(/Move 3 of 3/, {
		timeout: ENGINE_MS,
	});
	// Move 3: Show answer plays the device engine's best move and ends it.
	await expect(page.getByTestId("drill-show-answer")).toBeEnabled({
		timeout: ENGINE_MS,
	});
	await endDrill(page);
	await expect(page.getByTestId("drill-verdict")).toBeVisible();
	await expect(page.getByTestId("review-moves")).toBeVisible();
	await expect(page.getByTestId("answer-saved")).toBeVisible();

	page.off("requestfinished", finished);
	page.off("requestfailed", failed);
	expect(requests).toEqual([]);
	expect(
		errors.filter(
			(e) =>
				!/ERR_INTERNET_DISCONNECTED|Failed to fetch|Failed to load resource/.test(
					e,
				),
		),
	).toEqual([]);
	await context.close();
});
