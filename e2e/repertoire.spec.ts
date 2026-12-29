import { expect, type Page, test } from "@playwright/test";

import {
	fixtureGames,
	openingPlayer,
	openPosition,
	READY_MS,
} from "./repertoire-helpers";

test.use({ viewport: { width: 390, height: 844 } });
test.describe.configure({ mode: "serial", timeout: READY_MS + 60_000 });

let page: Page;
let errors: string[];

test.beforeAll(async ({ browser }) => {
	test.setTimeout(READY_MS + 60_000);
	({ page, errors } = await openingPlayer(browser, "repertoireview"));
});

test.afterAll(async () => {
	await page?.context().close();
});

test("003 US1.1 repertoire.per-colour: after the Backfill the Player sees one tree for White and one for Black", async () => {
	await page.goto("/repertoire");
	await expect(page.getByTestId("repertoire-tree-white")).toBeVisible();
	await expect(page.getByTestId("repertoire-tree-black")).toBeVisible();

	// White's tree: the Player moves first, 1.e4 in every White Game.
	const position = page.getByTestId("repertoire-position");
	await expect(position).toHaveAttribute("data-player-to-move", "true");
	await expect(
		page.locator('[data-testid="repertoire-move"] [data-uci]'),
	).toHaveAttribute("data-uci", "e2e4");

	// Black's tree: the opponent moves first; 1.e4 and 1.d4 are in the Games.
	await page.getByTestId("repertoire-tree-black").click();
	await expect(page).toHaveURL(/colour=black/);
	await expect(position).toHaveAttribute("data-player-to-move", "false");
	const replies = page.getByTestId("repertoire-reply");
	await expect(
		replies.filter({ has: page.getByTestId("reply-e2e4") }),
	).toHaveCount(1);
	await expect(
		replies.filter({ has: page.getByTestId("reply-d2d4") }),
	).toHaveCount(1);
	await expect(page.getByTestId("board")).toBeVisible();
	expect(errors).toEqual([]);
});

test("003 US1.6 repertoire.position-stats: a position shows how many of the Player's Games reached it and their results from there", async () => {
	const stats = page.getByTestId("position-stats");
	const check = async (
		games: { sans: string[]; result: "w" | "d" | "l" }[],
	) => {
		const count = (r: string) => games.filter((g) => g.result === r).length;
		await expect(stats).toHaveAttribute("data-reached", String(games.length));
		await expect(stats).toHaveAttribute("data-w", String(count("w")));
		await expect(stats).toHaveAttribute("data-d", String(count("d")));
		await expect(stats).toHaveAttribute("data-l", String(count("l")));
		await expect(stats).toContainText(
			`Reached in ${games.length} of your Games`,
		);
	};

	const white = fixtureGames("white");
	expect(white).toHaveLength(30);
	await openPosition(page, "white", []);
	await check(white);

	await openPosition(page, "white", ["e2e4", "e7e5"]);
	await check(white.filter((g) => g.sans[0] === "e4" && g.sans[1] === "e5"));

	const black = fixtureGames("black");
	await openPosition(page, "black", ["d2d4"]);
	await check(black.filter((g) => g.sans[0] === "d4"));
	expect(errors).toEqual([]);
});
