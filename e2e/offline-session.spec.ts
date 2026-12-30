import { type BrowserContext, expect, type Page, test } from "@playwright/test";

import { collectErrors, currentDrill, mistakeOf } from "./fixtures";
import {
	answerCurrent,
	deviceLog,
	ENGINE_MS,
	itemKind,
	newDevice,
	nextItem,
	type OfflinePlayer,
	offlinePlayer,
	pendingCount,
	playMissedWin,
	READY_MS,
	SEED_MS,
	signInOn,
	startSession,
	untilReady,
} from "./offline";

/**
 * Spec 004 US1.2, US1.4 and US1.5 on one Player with 120 Games, about 500
 * Mistake Drills, Missed Wins, Opening Drills, puzzles and a Missed Wins
 * Focus, on a device made Ready Offline and then cut off for every test.
 */
test.use({ viewport: { width: 390, height: 844 } });
test.describe.configure({ mode: "serial", timeout: 300_000 });

let context: BrowserContext;
let page: Page;
let player: OfflinePlayer;
let errors: string[];

/** Errors a page logs, less the failed requests a page with no connection makes. */
function realErrors(): string[] {
	return errors.filter(
		(e) =>
			!/ERR_INTERNET_DISCONNECTED|Failed to fetch|Failed to load resource/.test(
				e,
			),
	);
}

test.beforeAll(async ({ browser }, testInfo) => {
	test.setTimeout(SEED_MS + READY_MS);
	player = await offlinePlayer("offlinesession", {
		games: 120,
		focus: "missed_wins",
		// A light day: with hundreds of due Drills the 15-minute budget holds
		// only due Mistakes (002 session.contents), and no new Opening Drill or
		// puzzle would come up for US1.2 to play.
		answers: 12,
	});
	expect(player.seeded.missedWinDrillIds.length).toBeGreaterThan(0);
	expect(player.seeded.openingDrillIds.length).toBeGreaterThan(0);
	context = await newDevice(browser);
	page = await signInOn(context, testInfo, player.email);
	errors = collectErrors(page);
	await untilReady(page);
	await context.setOffline(true);
});

test.afterAll(async () => {
	await context?.close();
});

/** Set the Focus on the Focus page, as the Player picks it. */
async function pickFocus(label: string): Promise<void> {
	await page.goto("/focus");
	await page.getByRole("tab", { name: "Pick your own" }).click();
	const pick = page.getByRole("radio", { name: new RegExp(`^${label}`) });
	await pick.click();
	await expect(pick).toBeChecked();
	await expect(page.getByTestId("focus-effective")).toHaveText(label);
}

/** Move on until a Mistake or Puzzle Drill (no Focus rule touches Opening Drills) is on the board. */
async function untilSingleDrill(): Promise<string> {
	await startSession(page);
	for (let i = 0; i < 30; i++) {
		const kind = await itemKind(page);
		if (kind === "mistake" || kind === "puzzle")
			return (await currentDrill(page)).id;
		await answerCurrent(page);
		await nextItem(page);
	}
	throw new Error("no Mistake or Puzzle Drill in the Session");
}

test("004 US1.2 offline.full-training: with no connection the Session plays Mistake, Opening line and Puzzle Drills under the Missed Wins Focus, with the play-out against the device engine", async () => {
	test.setTimeout(600_000);
	await startSession(page);
	const missed = new Set(player.seeded.missedWinDrillIds);
	const seen = new Set<string>();
	let playout = "";
	for (let i = 0; i < 80; i++) {
		if ((await page.getByTestId("session-current").count()) === 0) break;
		const kind = await itemKind(page);
		const { id } = await currentDrill(page);
		if (missed.has(id) && playout === "") {
			const { best } = await mistakeOf(id);
			playout = await playMissedWin(page, best);
			seen.add("missed-win");
		} else {
			await answerCurrent(page);
		}
		seen.add(kind);
		if (kind !== "opening-line")
			await expect(
				page.getByTestId("session-current").getByTestId("answer-saved"),
			).toBeVisible();
		if (
			["mistake", "opening-line", "puzzle", "missed-win"].every((k) =>
				seen.has(k),
			)
		)
			break;
		await nextItem(page);
	}
	expect([...seen].sort()).toEqual(
		expect.arrayContaining(["missed-win", "mistake", "opening-line", "puzzle"]),
	);
	expect(playout).toBe("true");
	const own = (await deviceLog(page, player.playerId)).filter(
		(e) => e.own && e.kind === "answer",
	);
	expect(own.length).toBeGreaterThanOrEqual(3);
	expect(own.every((e) => e.state === "unsent")).toBe(true);
	expect(realErrors()).toEqual([]);
});

test("004 US1.2 focus-rule.rushed-wait offline: a Focus set offline to Rushed Moves holds the board for 5 seconds", async () => {
	await pickFocus("Rushed Moves");
	await untilSingleDrill();
	const countdown = page.getByTestId("drill-countdown");
	await expect(countdown).toBeVisible();
	// A move made during the wait is not taken (002 focus-rule.rushed-wait).
	await expect(countdown).toHaveCount(0, { timeout: 10_000 });
	await answerCurrent(page);
	await nextItem(page);
});

test("004 US1.2 focus-rule.time-trouble-clock offline: a Focus set offline to Time Trouble runs the Drill clock", async () => {
	await pickFocus("Time Trouble");
	await untilSingleDrill();
	await expect(page.getByTestId("drill-clock")).toBeVisible();
	await expect(page.getByTestId("drill-countdown")).toHaveCount(0);
	await answerCurrent(page);
	await nextItem(page);
});

test("004 US1.2 focus-rule.phase-filter offline: a game-phase Focus set offline plays Drills with no clock and no wait", async () => {
	await pickFocus("Endgame");
	await untilSingleDrill();
	await expect(page.getByTestId("drill-clock")).toHaveCount(0);
	await expect(page.getByTestId("drill-countdown")).toHaveCount(0);
	await answerCurrent(page);
	// The Focus changes made offline are log entries waiting to be sent (settings.logged).
	const settings = (await deviceLog(page, player.playerId)).filter(
		(e) => e.own && e.kind === "setting" && e.state === "unsent",
	);
	expect(settings.length).toBeGreaterThanOrEqual(3);
	await nextItem(page);
	await pickFocus("Missed Wins");
});

test("004 US1.4 offline.shows-last-sync: with no connection the Repertoire, Progress and a Weakness Area's Mistakes show what the device last received, with the time of the last sync", async () => {
	await page.goto("/repertoire?colour=white");
	await expect(page.getByTestId("repertoire-position")).toBeVisible();
	await expect(
		page.locator('[data-testid="repertoire-move"] [data-uci]'),
	).toBeVisible();
	await expect(page.getByTestId("last-sync")).toBeVisible();
	await expect(page.getByTestId("last-sync")).toContainText(/\d/);

	await page.goto("/progress");
	await expect(page.getByTestId("rating-blitz-latest")).toBeVisible();
	await page.getByRole("tab", { name: "Areas by week" }).click();
	await expect(page.getByTestId("area-week-row").first()).toBeVisible();
	await expect(page.getByTestId("last-sync")).toBeVisible();

	await page.goto("/weakness");
	const rows = page.getByTestId("cost-row");
	await expect(rows).toHaveCount(6);
	await rows.first().getByRole("link").click();
	const mistake = page.getByTestId("mistake").first();
	await expect(mistake).toBeVisible();
	await expect(mistake.getByTestId("mistake-best")).not.toBeEmpty();
	await expect(page.getByTestId("last-sync")).toBeVisible();
	expect(realErrors()).toEqual([]);
});

test("004 US1.5 offline.says-needs-connection: linking an account with no connection says it needs one, and nothing answered offline is lost", async () => {
	const before = (await deviceLog(page, player.playerId)).filter(
		(e) => e.own && e.state === "unsent",
	);
	expect(before.length).toBeGreaterThan(0);
	const pendingBefore = await pendingCount(page);
	expect(pendingBefore).toBe(before.length);

	await page.goto("/link");
	await page.getByLabel("chess.com username").fill("someoneelse");
	await page
		.getByRole("button", { name: /Switch account|Link account/ })
		.click();
	await expect(page.getByTestId("needs-connection")).toBeVisible({
		timeout: ENGINE_MS,
	});
	await expect(page.getByTestId("current-account")).toHaveText(player.username);

	const after = (await deviceLog(page, player.playerId)).filter(
		(e) => e.own && e.state === "unsent",
	);
	expect(after.map((e) => e.id).sort()).toEqual(before.map((e) => e.id).sort());
	expect(await pendingCount(page)).toBe(pendingBefore);
});
