import { expect, type Page, test } from "@playwright/test";

import { addAnswer } from "./fixtures";
import {
	openingPlayer,
	openPosition,
	playerMove,
	READY_MS,
	sessionDrillIds,
} from "./repertoire-helpers";

/**
 * Editing the Repertoire (spec 003, User Story 3) on one Player, in order:
 * replace, see a loss, reset, add a reply, remove a reply. The loss check
 * runs on the real on-device engine.
 */
test.use({ viewport: { width: 390, height: 844 } });
test.describe.configure({ mode: "serial", timeout: 150_000 });

/** The server rebuilds 10 s after an edit; the build may wait on the engine. */
const REBUILT_MS = 120_000;

let page: Page;
let playerId: string;
let errors: string[];
/** White's move after 1.e4 e5 as the Games give it. */
let built: { uci: string; source: string; drillId: string };
let firstMove: string;

test.beforeAll(async ({ browser }) => {
	test.setTimeout(READY_MS + 60_000);
	({ page, playerId, errors } = await openingPlayer(browser, "repertoireedit"));
	await openPosition(page, "white", []);
	firstMove = (await playerMove(page)).uci;
});

test.afterAll(async () => {
	await page?.context().close();
});

/** Reload until `check` passes: the rebuild lands through the server. */
async function afterRebuild(check: () => Promise<boolean>): Promise<void> {
	await expect
		.poll(
			async () => {
				await page.reload();
				await expect(page.getByTestId("repertoire-position")).toBeVisible();
				return check();
			},
			{ timeout: REBUILT_MS, intervals: [3_000] },
		)
		.toBe(true);
}

test("003 US3.1 edit.replace-move: a replaced move takes the old one's place as a new Opening Drill, and the tree below is rebuilt from it", async () => {
	await openPosition(page, "white", [firstMove, "e7e5"]);
	built = await playerMove(page);
	const replacement = built.uci === "b1c3" ? "d2d4" : "b1c3";

	await page.getByTestId("edit-replace").click();
	await page.getByTestId(`pick-${replacement}`).click();
	await expect(
		page.getByTestId("edit-no-loss").or(page.getByTestId("edit-loss")),
	).toBeVisible({ timeout: 60_000 });
	await page.getByTestId("edit-confirm").click();

	// The edit shows once it is on the device (spec 004 `edits.logged`).
	await expect.poll(async () => (await playerMove(page)).uci).toBe(replacement);
	const now = await playerMove(page);
	expect(now.uci).toBe(replacement);
	expect(now.source).toBe("edit");
	expect(now.drillId).not.toBe(built.drillId);
	expect(now.drillId).toContain(`:${replacement}`);

	// Below the new move: pending at once, then rebuilt by the server.
	await page.getByTestId("repertoire-move").click();
	await expect(page.getByTestId("repertoire-position")).toHaveAttribute(
		"data-player-to-move",
		"false",
	);
	await afterRebuild(
		async () => (await page.getByTestId("position-pending").count()) === 0,
	);
	expect(errors).toEqual([]);
});

test("003 edit.shows-loss: a replacement 10 or more points below the engine's best shows its loss before it is confirmed", async () => {
	await openPosition(page, "white", [firstMove, "e7e5"]);
	await page.getByTestId("edit-replace").click();
	// 2.Ba6 gives the bishop away.
	await page.getByTestId("pick-f1a6").click();
	await expect(page.getByTestId("edit-checking")).toBeVisible();
	const loss = page.getByTestId("edit-loss");
	await expect(loss).toBeVisible({ timeout: 60_000 });
	expect(Number(await loss.getAttribute("data-loss"))).toBeGreaterThanOrEqual(
		10,
	);
	await expect(loss).toContainText("points of win chance");
	await expect(page.getByTestId("edit-confirm")).toBeEnabled();
	await page.getByRole("button", { name: "Cancel" }).click();
	await expect(loss).toHaveCount(0);
});

test("003 US3.5 edit.reset: resetting an edit brings back the move the Games and Analysis give", async () => {
	await openPosition(page, "white", [firstMove, "e7e5"]);
	await page.getByTestId("edit-reset").click();
	await expect.poll(async () => (await playerMove(page)).uci).toBe(built.uci);
	const now = await playerMove(page);
	expect(now.uci).toBe(built.uci);
	expect(now.source).not.toBe("edit");
	expect(now.drillId).toBe(built.drillId);
	await expect(page.getByTestId("edit-reset")).toHaveCount(0);
	// The server keeps the reset.
	await afterRebuild(async () => (await playerMove(page)).uci === built.uci);
});

test("003 US3.2 edit.add-reply: an added reply gets the engine's best move as the Player's answer, which the Player can change", async () => {
	await openPosition(page, "white", [firstMove]);
	await page.getByTestId("edit-add-reply").click();
	const picks = page.locator('[data-testid^="pick-"]');
	const reply =
		(await page.getByTestId("pick-h7h6").count()) > 0
			? "h7h6"
			: ((await picks.first().getAttribute("data-testid")) ?? "").slice(5);
	await page.getByTestId(`pick-${reply}`).click();
	const row = page.locator(
		`[data-testid="repertoire-reply"][data-uci="${reply}"]`,
	);
	await expect(row).toHaveAttribute("data-source", "edit");

	await page.getByTestId(`reply-${reply}`).click();
	await expect(page.getByTestId("repertoire-position")).toHaveAttribute(
		"data-player-to-move",
		"true",
	);
	await afterRebuild(
		async () =>
			(await page
				.locator('[data-testid="repertoire-move"] [data-uci]')
				.count()) > 0,
	);
	const answer = await playerMove(page);
	// The engine's best move, as the answer to a reply no Game met.
	expect(["reply_answer", "edit_extension"]).toContain(answer.source);
	await expect(page.getByTestId("edit-replace")).toBeVisible();
});

test("003 US3.3 edit.remove-reply: a removed reply leaves the tree with everything below it, and its Opening Drills leave the Session", async () => {
	// A Drill below 1...c5 is due, so it is in today's Session.
	await openPosition(page, "white", [firstMove, "c7c5"]);
	const below = await playerMove(page);
	await addAnswer(
		playerId,
		below.drillId,
		new Date(Date.now() - 30 * 86400_000).toISOString(),
		"good",
	);
	await page.goto("/session");
	await expect
		.poll(() => sessionDrillIds(page), { timeout: 60_000, intervals: [2_000] })
		.toContain(below.drillId);

	await openPosition(page, "white", [firstMove]);
	const tab = page.getByTestId("repertoire-tree-white");
	const drillsBefore = Number(await tab.getAttribute("data-drills"));
	await page.getByTestId("reply-remove-c7c5").click();
	await page.getByTestId("edit-remove-confirm").click();
	await expect(page.getByTestId("reply-c7c5")).toHaveCount(0);
	await expect
		.poll(async () => Number(await tab.getAttribute("data-drills")))
		.toBeLessThan(drillsBefore);

	await page.goto("/session");
	await expect
		.poll(() => sessionDrillIds(page), { timeout: 60_000, intervals: [2_000] })
		.not.toContain(below.drillId);
	expect(errors).toEqual([]);
});
