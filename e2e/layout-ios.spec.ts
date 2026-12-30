/**
 * Spec 002 US8.1 in WebKit, Safari's engine (the ios-webkit project): at
 * 390 by 844 every page but Train fits one screen, with typical data and
 * with the largest fixture (`outcome.one-screen`). The same pages and
 * checks as e2e/layout.spec.ts, which runs them in Chromium.
 */
import { type Browser, expect, type Page, test } from "@playwright/test";

import { call } from "./fixtures";
import { type OfflinePlayer, offlinePlayer, SEED_MS } from "./offline";

const PHONE = { width: 390, height: 844 } as const;

interface LayoutPage {
	name: string;
	path: string;
	/** A test id that shows once the page has its data, not its placeholders. */
	ready: string;
	/** True when the page's content fits without even its body scrolling. */
	fits?: boolean;
}

const PAGES: readonly LayoutPage[] = [
	{ name: "Home", path: "/", ready: "home-session-link", fits: true },
	{ name: "Repertoire", path: "/repertoire", ready: "repertoire-position" },
	{ name: "Progress", path: "/progress", ready: "rating-blitz" },
	{ name: "More", path: "/more", ready: "more-settings", fits: true },
	{ name: "Weakness", path: "/weakness", ready: "cost-row", fits: true },
	{ name: "Weakness area", path: "/weakness/", ready: "mistake" },
	{ name: "Focus", path: "/focus", ready: "focus-summary" },
	{ name: "Settings", path: "/settings", ready: "new-limit" },
	{
		name: "Settings, Reminders",
		path: "/settings?tab=reminders",
		ready: "reminders-toggle",
	},
	{
		name: "Settings, Account",
		path: "/settings?tab=account",
		ready: "this-device",
	},
];

/** A seeded Player: `games` Games after a full Backfill, signed in on a new 390 by 844 page. */
async function seededPage(
	browser: Browser,
	name: string,
	games: number,
): Promise<{ page: Page; player: OfflinePlayer; area: string }> {
	// No sample puzzles: the pool is shared with the specs that train on the
	// hand-made ones (seed-offline.ts, `puzzles`).
	const player = await offlinePlayer(name, {
		games,
		answers: games,
		puzzles: false,
	});
	const context = await browser.newContext({ viewport: PHONE });
	const page = await context.newPage();
	await call("/login-as", { username: player.email });
	await page.goto("/api/auth/start?return=%2Fweakness");
	// The costliest area, which has the most Mistakes to list.
	const first = page.getByTestId("cost-row").first();
	await expect(first).toBeVisible({ timeout: 2 * SEED_MS });
	const area = (await first.getAttribute("data-candidate")) ?? "opening";
	return { page, player, area };
}

function pathOf(p: LayoutPage, area: string): string {
	return p.path === "/weakness/" ? `/weakness/${area}` : p.path;
}

/** Open a page and wait until its data, not a placeholder, is drawn. */
async function openPage(
	page: Page,
	p: LayoutPage,
	area: string,
): Promise<void> {
	await page.goto(pathOf(p, area));
	await expect(page.getByTestId(p.ready).first()).toBeVisible({
		timeout: 60_000,
	});
	await expect(page.getByTestId("tab-bar")).toBeVisible();
}

/** `outcome.one-screen`: the document scrolls no further than the viewport. */
async function pageHeight(
	page: Page,
): Promise<{ scrollHeight: number; innerHeight: number }> {
	return page.evaluate(() => ({
		scrollHeight: document.scrollingElement?.scrollHeight ?? 0,
		innerHeight: window.innerHeight,
	}));
}

async function expectOneScreen(page: Page, p: LayoutPage): Promise<void> {
	const { scrollHeight, innerHeight } = await pageHeight(page);
	expect(scrollHeight, `${p.name} scrolls`).toBeLessThanOrEqual(innerHeight);
	// The tab bar sits whole at the bottom of the screen.
	const bar = await page.getByTestId("tab-bar").boundingBox();
	expect(bar).not.toBeNull();
	expect((bar?.y ?? 0) + (bar?.height ?? 0)).toBeLessThanOrEqual(
		innerHeight + 0.5,
	);
	if (p.fits) {
		// Its content fits for real, not by scrolling the page's own body.
		const panel = await page
			.getByTestId("page-panel")
			.evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight }));
		expect(panel.scroll, `${p.name}'s body overflows`).toBeLessThanOrEqual(
			panel.client + 1,
		);
	}
}

test.describe.configure({ mode: "serial", timeout: 3 * SEED_MS });

for (const [label, games] of [
	["typical data", 30],
	["the largest fixture", 300],
] as const) {
	test(`002 US8.1 outcome.one-screen (WebKit, ${label}): every page fits a 390 by 844 screen`, async ({
		browser,
	}) => {
		const { page, area } = await seededPage(
			browser,
			`layoutios${games}`,
			games,
		);
		for (const p of PAGES) {
			await openPage(page, p, area);
			await expectOneScreen(page, p);
		}
		await page.context().close();
	});
}
