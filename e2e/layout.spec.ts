/**
 * Spec 002 `layout.*` and 003 `opening-info.fits-screen` at a 390 by 844
 * phone in Chromium: every page but Train fits one screen with typical
 * data and with the largest fixture, a seeded Player with 300 Games
 * (`outcome.one-screen`); the bar of 5 tabs is on every page and More
 * leads to Weakness, Focus and Settings; a long main line and note stay in
 * tabs under the board. e2e/layout-ios.spec.ts repeats US8.1 in WebKit.
 * The Train page is the Drill page's own spec (e2e/drill-layout.spec.ts).
 */
import { type Browser, expect, type Page, test } from "@playwright/test";

import { OPENING_NOTES } from "../src/domain/openings/notes";
import { call } from "./fixtures";
import {
	type OfflinePlayer,
	offlinePlayer,
	openRepertoirePosition,
	SEED_MS,
} from "./offline";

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

test.describe.configure({ mode: "serial", timeout: 2 * SEED_MS + 120_000 });

const TABS = [
	["tab-home", "Home"],
	["tab-train", "Train"],
	["tab-repertoire", "Repertoire"],
	["tab-progress", "Progress"],
	["tab-more", "More"],
] as const;

test.describe("typical data", () => {
	let page: Page;
	let area: string;

	test.beforeAll(async ({ browser }) => {
		test.setTimeout(2 * SEED_MS + 60_000);
		({ page, area } = await seededPage(browser, "layouttypical", 30));
	});

	test.afterAll(async () => {
		await page?.context().close();
	});

	test("002 US8.1 layout.no-scroll: with typical data every page fits a 390 by 844 screen", async () => {
		const testInfo = test.info();
		for (const p of PAGES) {
			await openPage(page, p, area);
			await expectOneScreen(page, p);
			await page.screenshot({
				path: testInfo.outputPath(`typical-${p.name.replace(/\W+/g, "-")}.png`),
			});
		}
		// The second tab of each tabbed page fits as well.
		await openPage(page, PAGES[2] as LayoutPage, area);
		await page.getByTestId("progress-tabs-tab-areas").click();
		await expect(page.getByTestId("area-week-row").first()).toBeVisible();
		await expectOneScreen(page, PAGES[2] as LayoutPage);
		await openPage(page, PAGES[6] as LayoutPage, area);
		await page.getByTestId("focus-tabs-tab-pick").click();
		await expect(page.getByRole("radio", { name: /^Automatic/ })).toBeVisible();
		await expectOneScreen(page, PAGES[6] as LayoutPage);
	});

	test("002 US8.7 layout.page-fixed: dragging a page never moves it, even with content taller than the screen; a long list scrolls only inside its panel", async () => {
		for (const p of [PAGES[0], PAGES[5]] as LayoutPage[]) {
			await openPage(page, p, area);
			// Something taller than the screen, as a stray banner or a long
			// note would be.
			await page.evaluate(() => {
				const tall = document.createElement("div");
				tall.style.height = "3000px";
				document.body.append(tall);
			});
			await page.mouse.move(195, 40);
			await page.mouse.wheel(0, 1500);
			await page.mouse.move(195, 500);
			await page.mouse.wheel(0, 5000);
			await page.mouse.wheel(0, 5000);
			await expect
				.poll(() =>
					page.evaluate(() => window.scrollY + document.body.scrollTop),
				)
				.toBe(0);
		}
	});

	test("002 US8.1 layout.placeholders: a page that loads shows placeholders, never a Loading text", async () => {
		const texts: string[] = [];
		for (const p of PAGES) {
			await page.goto(pathOf(p, area));
			// Read the body right away, while the page may still be loading.
			texts.push(await page.locator("body").innerText());
			await expect(page.getByTestId(p.ready).first()).toBeVisible({
				timeout: 60_000,
			});
		}
		for (const text of texts) expect(text).not.toContain("Loading...");
	});

	test("002 US8.1 layout.system-fonts: the pages use the system fonts and load no web font", async () => {
		const fonts: string[] = [];
		page.on("request", (r) => {
			if (r.resourceType() === "font") fonts.push(r.url());
		});
		for (const p of PAGES.slice(0, 4)) await openPage(page, p, area);
		const faces = await page.evaluate(() => document.fonts.size);
		expect(faces).toBe(0);
		expect(fonts).toEqual([]);
		const family = await page
			.locator("body")
			.evaluate((b) => getComputedStyle(b).fontFamily);
		expect(family).toMatch(/^system-ui/);
	});

	test("002 US8.2 layout.nav-tabs: every page has the 5 tabs at the bottom, and More leads to Weakness, Focus and Settings", async () => {
		for (const p of PAGES) {
			await openPage(page, p, area);
			const links = page.getByTestId("tab-bar").getByRole("link");
			await expect(links).toHaveCount(5);
			for (const [i, [id, label]] of TABS.entries()) {
				const tab = links.nth(i);
				await expect(tab).toHaveAttribute("data-testid", id);
				await expect(tab).toHaveText(label);
				// layout.actions-reachable: a 44 by 44 point target, on screen.
				const box = await tab.boundingBox();
				expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
				expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
				expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(
					PHONE.height,
				);
			}
			// The current tab is marked; Weakness, Focus and Settings sit under More.
			const current =
				p.path === "/"
					? "tab-home"
					: p.path.startsWith("/repertoire")
						? "tab-repertoire"
						: p.path.startsWith("/progress")
							? "tab-progress"
							: "tab-more";
			await expect(
				page.getByTestId("tab-bar").locator('[aria-current="page"]'),
			).toHaveAttribute("data-testid", current);
		}

		for (const [link, heading] of [
			["more-weakness", "Weakness Areas"],
			["more-focus", "Focus"],
			["more-settings", "Settings"],
		] as const) {
			await page.getByTestId("tab-more").click();
			await expect(
				page.getByRole("heading", { level: 1, name: "More" }),
			).toBeVisible();
			await page.getByTestId(link).click();
			await expect(
				page.getByRole("heading", { level: 1, name: heading }),
			).toBeVisible();
		}
		// The Linked Account and signing out sit in Settings.
		await page.getByRole("tab", { name: "Account" }).click();
		await expect(page.getByTestId("settings-linked-username")).toBeVisible();
		await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
		await page.getByTestId("tab-train").click();
		await expect(page).toHaveURL(/\/session$/);
	});

	test("003 US5.5 opening-info.fits-screen: a position with a long main line and the longest note does not scroll; name, board and the Player's move stay on screen, main line and note in tabs", async () => {
		const testInfo = test.info();
		// 1.e4 e5 in the seeded White tree: a named opening with a style
		// note. The seeded lines are 3 moves deep, so the main line is drawn
		// out to 12 full moves (24 plies) and the note replaced by the longest
		// one the app holds: the layout must hold the longest content it can get.
		await openRepertoirePosition(page, "white", ["e2e4", "e7e5"]);
		const moves = page.getByTestId("main-line-move");
		await expect(moves.first()).toBeVisible();
		await page.getByTestId("main-line").evaluate((list) => {
			const last = list.lastElementChild;
			while (last && list.children.length < 24)
				list.appendChild(last.cloneNode(true));
		});
		expect(await moves.count()).toBeGreaterThanOrEqual(24);
		await expect(page.getByTestId("opening-name")).toBeVisible();

		// The longest note the app holds, in place of this one.
		const longest = Object.values(OPENING_NOTES).reduce((a, b) =>
			b.length > a.length ? b : a,
		);
		const tabs = page.getByTestId("position-tabs");
		const lineTab = tabs.getByRole("tab", { name: "Main line" });
		const noteTab = tabs.getByRole("tab", { name: "Note" });
		await expect(lineTab).toHaveAttribute("aria-selected", "true");
		await expect(noteTab).toBeEnabled();

		const onScreen = async () => {
			const { scrollHeight, innerHeight } = await pageHeight(page);
			expect(scrollHeight).toBeLessThanOrEqual(innerHeight);
			for (const id of ["opening-name", "board", "repertoire-move"]) {
				const box = await page.getByTestId(id).first().boundingBox();
				expect(box, id).not.toBeNull();
				expect(box?.y ?? -1, id).toBeGreaterThanOrEqual(0);
				expect((box?.y ?? 0) + (box?.height ?? 0), id).toBeLessThanOrEqual(
					innerHeight,
				);
			}
			// The tabs start below the board.
			const board = await page.getByTestId("board").first().boundingBox();
			const tabBox = await lineTab.boundingBox();
			expect(tabBox?.y ?? 0).toBeGreaterThanOrEqual(
				(board?.y ?? 0) + (board?.height ?? 0),
			);
		};
		await onScreen();
		await page.screenshot({ path: testInfo.outputPath("us5.5-main-line.png") });
		await noteTab.click();
		const note = page.getByTestId("opening-note");
		await expect(note).toBeVisible();
		await note.evaluate((el, text) => {
			el.textContent = text;
		}, longest);
		await onScreen();
		await page.screenshot({ path: testInfo.outputPath("us5.5-note.png") });
		await lineTab.click();
		await expect(moves.first()).toBeVisible();
		await onScreen();
	});
});

test.describe("the largest fixture", () => {
	let page: Page;
	let area: string;

	test.beforeAll(async ({ browser }) => {
		test.setTimeout(2 * SEED_MS + 60_000);
		({ page, area } = await seededPage(browser, "layoutlargest", 300));
	});

	test.afterAll(async () => {
		await page?.context().close();
	});

	test("002 US8.1 outcome.one-screen: with 300 Games every page still fits a 390 by 844 screen, long lists scrolling inside their panels", async () => {
		const testInfo = test.info();
		for (const p of PAGES) {
			await openPage(page, p, area);
			await expectOneScreen(page, p);
			await page.screenshot({
				path: testInfo.outputPath(`largest-${p.name.replace(/\W+/g, "-")}.png`),
			});
		}
		// The Weakness area's Mistakes scroll inside their own panel.
		await openPage(page, PAGES[5] as LayoutPage, area);
		const list = page.getByTestId("mistake-list");
		const sizes = await list.evaluate((el) => ({
			scroll: el.scrollHeight,
			client: el.clientHeight,
		}));
		expect(sizes.scroll).toBeGreaterThan(sizes.client);
		// The last Mistake is reached by scrolling the panel, not the page.
		const last = page.getByTestId("mistake").last();
		await last.scrollIntoViewIfNeeded();
		await expect(last).toBeInViewport();
		expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
		await expectOneScreen(page, PAGES[5] as LayoutPage);
	});
});
