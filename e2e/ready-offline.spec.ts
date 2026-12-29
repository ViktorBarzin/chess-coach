import { type BrowserContext, expect, type Page, test } from "@playwright/test";

import { call, collectErrors } from "./fixtures";
import {
	deviceGameIds,
	grantLastingStorage,
	indicator,
	newDevice,
	type OfflinePlayer,
	offlinePlayer,
	originOf,
	READY_MS,
	SEED_MS,
	untilReady,
} from "./offline";

/**
 * Spec 004 User Story 3 on a Player with a full Backfill (300 Games): an
 * empty device fills to Ready Offline, shows what is missing on the way,
 * stays under 50 MB, and mirrors a Game the server analyses later with no
 * action from the Player.
 */
test.describe.configure({ mode: "serial", timeout: 300_000 });

let context: BrowserContext;
let page: Page;
let player: OfflinePlayer;
let errors: string[];
let releasePull: () => void = () => {};

test.beforeAll(async () => {
	test.setTimeout(SEED_MS);
	player = await offlinePlayer("readyoffline", {
		focus: "opening",
		answers: 500,
	});
});

test.afterAll(async () => {
	await context?.close();
});

test("004 US3.2 ready.indicator: on a device that is not Ready Offline, tapping the indicator shows what is missing and how far the download has got", async ({
	browser,
}, testInfo) => {
	context = await newDevice(browser);
	page = await context.newPage();
	errors = collectErrors(page);
	await grantLastingStorage(context, page, originOf(testInfo));
	// A slow connection: the first pull answers only once the panel was read.
	const held = new Promise<void>((resolve) => {
		releasePull = resolve;
	});
	let first = true;
	await context.route("**/api/sync/pull**", async (route) => {
		if (first) {
			first = false;
			await held;
		}
		await route.continue();
	});
	await call("/login-as", { username: player.email });
	await page.goto(`/api/auth/start?return=${encodeURIComponent("/session")}`);
	await expect(page).toHaveURL(/\/session$/);

	const button = indicator(page);
	await expect(button).toHaveAttribute("data-ready", "false");
	await button.click();
	const panel = page.getByTestId("ready-missing");
	await expect(panel).toBeVisible();
	await expect(panel.getByTestId("ready-item-data")).toBeVisible();
	await expect(panel.getByTestId("ready-progress-data")).toHaveText(/^\d+%$/);
	await button.click();
	await expect(panel).toHaveCount(0);
});

test("004 US3.1 ready.indicator: once the mirror is complete the indicator shows Ready Offline (outcome.ready-in-5min)", async () => {
	test.setTimeout(READY_MS + 60_000);
	const started = Date.now();
	releasePull();
	await untilReady(page);
	console.log(
		`outcome.ready-in-5min: ${Date.now() - started} ms for 300 Games`,
	);
	await expect(indicator(page)).toHaveText("Ready Offline");
	const games = await deviceGameIds(page, player.playerId);
	expect(games).toEqual(expect.arrayContaining(player.seeded.gameIds));
	await indicator(page).click();
	await expect(page.getByTestId("ready-missing")).not.toContainText(
		"Still missing",
	);
	await indicator(page).click();
	expect(errors).toEqual([]);
});

test("004 outcome.device-under-50mb: the full mirror of a Player with 300 Games, with the app and engine, takes under 50 MB on the device", async () => {
	const estimate = await page.evaluate(async () => {
		const e = (await navigator.storage.estimate()) as StorageEstimate & {
			usageDetails?: Record<string, number>;
		};
		return { usage: e.usage ?? 0, details: e.usageDetails ?? {} };
	});
	const mb = (n: number) => (n / 1024 / 1024).toFixed(1);
	console.log(
		`outcome.device-under-50mb: ${mb(estimate.usage)} MB (${Object.entries(
			estimate.details,
		)
			.map(([k, v]) => `${k} ${mb(v)} MB`)
			.join(", ")})`,
	);
	expect(estimate.usage).toBeGreaterThan(0);
	expect(estimate.usage).toBeLessThan(50 * 1024 * 1024);
});

test("004 US3.3 mirror.automatic: a Game the server imports and analyses later is mirrored with no action, and the indicator shows the change until it is done", async () => {
	test.setTimeout(300_000);
	const before = new Set(
		(
			(await call("/player-games", { playerId: player.playerId })) as {
				gameId: string;
			}[]
		).map((g) => g.gameId),
	);
	// Record every state the indicator takes from here on.
	await page.evaluate(() => {
		const el = document.querySelector('[data-testid="ready-offline"]');
		if (!el) throw new Error("no indicator");
		const seen: string[] = [el.getAttribute("data-ready") ?? ""];
		(window as unknown as { readySeen: string[] }).readySeen = seen;
		new MutationObserver(() =>
			seen.push(el.getAttribute("data-ready") ?? ""),
		).observe(el, { attributes: true, attributeFilter: ["data-ready"] });
	});
	const url = page.url();

	await call("/new-chesscom-game", {
		playerId: player.playerId,
		username: player.username,
	});
	// The every-minute check imports it and the fake engine analyses it.
	let gameId = "";
	await expect
		.poll(
			async () => {
				const rows = (await call("/player-games", {
					playerId: player.playerId,
				})) as { gameId: string; source: string; state: string | null }[];
				const added = rows.find(
					(r) => !before.has(r.gameId) && r.state === "done",
				);
				gameId = added?.gameId ?? "";
				return gameId;
			},
			{ timeout: 180_000, intervals: [2_000] },
		)
		.not.toBe("");

	await expect
		.poll(
			async () => (await deviceGameIds(page, player.playerId)).includes(gameId),
			{
				timeout: 90_000,
				intervals: [1_000],
			},
		)
		.toBe(true);
	await untilReady(page, 90_000);
	const seen = await page.evaluate(
		() => (window as unknown as { readySeen: string[] }).readySeen,
	);
	expect(seen[0]).toBe("true");
	expect(seen).toContain("false");
	expect(seen.at(-1)).toBe("true");
	// No reload, no navigation: the Player did nothing.
	expect(page.url()).toBe(url);
	expect(errors).toEqual([]);
});
