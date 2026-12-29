import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";

import type { OpeningsTable } from "../src/domain/openings";
import { lineKeys } from "../src/domain/position-key";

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

/** The committed openings table, as the page loads it. */
const OPENINGS = JSON.parse(
	readFileSync(
		resolve(import.meta.dirname, "../src/domain/openings/openings.gen.json"),
		"utf8",
	),
) as OpeningsTable;

/** openingplayer's Najdorf as White, in 5 Games: 1.e4 c5 2.Nf3 d6 3.d4 cxd4 4.Nxd4 Nf6 5.Nc3 a6. */
const NAJDORF = [
	"e2e4",
	"c7c5",
	"g1f3",
	"d7d6",
	"d2d4",
	"c5d4",
	"f3d4",
	"g8f6",
	"b1c3",
	"a7a6",
];

test("003 US5.1 opening-info.name: a position the lichess list names shows that opening's name and ECO code", async () => {
	const key = await openPosition(page, "white", NAJDORF);
	expect(OPENINGS[key]).toEqual(["B90", "Sicilian Defense: Najdorf Variation"]);
	const name = page.getByTestId("opening-name");
	await expect(name).toHaveAttribute("data-eco", "B90");
	await expect(name).toHaveText("B90 Sicilian Defense: Najdorf Variation");

	// 1...c5 is named on its own.
	await openPosition(page, "white", ["e2e4", "c7c5"]);
	await expect(name).toHaveAttribute("data-eco", "B20");
	await expect(name).toHaveText("B20 Sicilian Defense");

	// The start position has no name, ECO code or note.
	await openPosition(page, "white", []);
	await expect(page.getByTestId("main-line")).toBeVisible();
	await expect(name).toHaveCount(0);
	await expect(page.getByTestId("opening-note")).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("003 US5.2 opening-info.name: a position the list does not name shows the last named position on the line to it", async () => {
	const name = page.getByTestId("opening-name");
	// 5.Nc3 in the Sicilian is not in the list; 4...Nf6 before it is.
	const afterNc3 = NAJDORF.slice(0, 9);
	const key = await openPosition(page, "white", afterNc3);
	expect(OPENINGS[key]).toBeUndefined();
	expect(OPENINGS[lineKeys(afterNc3, 8).at(-1) as string]).toEqual([
		"B54",
		"Sicilian Defense: Modern Variations, Main Line",
	]);
	await expect(name).toHaveAttribute("data-eco", "B54");
	await expect(name).toHaveText(
		"B54 Sicilian Defense: Modern Variations, Main Line",
	);

	// The same in Black's tree: 4.Ba4 in the Ruy Lopez, after 3...a6.
	const ruy = ["e2e4", "e7e5", "g1f3", "b8c6", "f1b5", "a7a6", "b5a4"];
	const ruyKey = await openPosition(page, "black", ruy);
	expect(OPENINGS[ruyKey]).toBeUndefined();
	await expect(name).toHaveAttribute("data-eco", "C70");
	await expect(name).toHaveText("C70 Ruy Lopez: Morphy Defense");
	expect(errors).toEqual([]);
});

test("003 US5.4 opening-info.main-line: a position shows the Repertoire main line from it, the Player's next move highlighted", async () => {
	const moves = page.getByTestId("main-line-move");
	const ucis = () =>
		moves.evaluateAll((els) => els.map((e) => e.getAttribute("data-uci")));
	// openingplayer's White Games: 17 Italian Games (1...e5) and 13 Sicilians,
	// and the Italian Games mostly go 5.d3 d6.
	const ITALIAN = [
		"e2e4",
		"e7e5",
		"g1f3",
		"b8c6",
		"f1c4",
		"f8c5",
		"c2c3",
		"g8f6",
		"d2d3",
		"d7d6",
	];
	await openPosition(page, "white", []);
	await expect(moves.first()).toHaveAttribute("data-uci", "e2e4");
	expect((await ucis()).slice(0, ITALIAN.length)).toEqual(ITALIAN);
	await expect(moves.first()).toHaveAttribute("data-next", "true");
	await expect(moves.first()).toHaveAttribute("data-by", "player");
	await expect(
		page.locator('[data-testid="main-line-move"][data-next="true"]'),
	).toHaveCount(1);
	await expect(page.getByTestId("main-line")).toContainText(
		"1. e4 e5 2. Nf3 Nc6 3. Bc4",
	);

	// From an opponent position the line starts with the reply met most, and
	// the Player's next move is the one after it.
	await openPosition(page, "white", ["e2e4"]);
	await expect(moves.nth(0)).toHaveAttribute("data-uci", "e7e5");
	await expect(moves.nth(0)).toHaveAttribute("data-next", "false");
	await expect(moves.nth(1)).toHaveAttribute("data-uci", "g1f3");
	await expect(moves.nth(1)).toHaveAttribute("data-next", "true");
	await expect(page.getByTestId("main-line")).toContainText("1... e5 2. Nf3");

	// Each move links to the position after it.
	const position = page.getByTestId("repertoire-position");
	await moves.nth(1).getByRole("link").click();
	await expect(position).toHaveAttribute(
		"data-key",
		lineKeys(ITALIAN, 3).at(-1) as string,
	);
	await expect(moves.first()).toHaveAttribute("data-uci", "b8c6");

	// The Player's move in a Black position is highlighted the same way.
	await openPosition(page, "black", ["e2e4"]);
	await expect(moves.first()).toHaveAttribute("data-uci", "e7e5");
	await expect(moves.first()).toHaveAttribute("data-next", "true");
	expect(errors).toEqual([]);
});
