import { expect, type Page, test } from "@playwright/test";
import { Chess } from "chess.js";

import { app } from "../src/app.config";
import {
	answerAndNext,
	chesscomPlayer,
	collectErrors,
	currentDrill,
	importPuzzles,
	linkFromHome,
	mistakeOf,
	newPlayer,
	playerTurn,
	playMove,
	someMove,
} from "./fixtures";

test.use({ viewport: { width: 390, height: 844 } });

test.beforeAll(async () => {
	await importPuzzles();
});

/** Link a chess.com player whose Games the fake engine analyses, then open today's Session. */
async function sessionWithMistakes(page: Page): Promise<void> {
	const username = await chesscomPlayer(6);
	await linkFromHome(page, username);
	await expect(page.getByTestId("backfill")).toHaveAttribute(
		"data-state",
		"done",
		{ timeout: 90_000 },
	);
	await page.getByTestId("home-session-link").click();
	await expect(page).toHaveURL(/\/session$/);
	await page.getByTestId("session-start").click();
}

/** Answer Drills until a Mistake Drill is on the board; returns its ID. */
async function untilMistake(page: Page): Promise<string> {
	for (let i = 0; i < 30; i++) {
		const { id } = await currentDrill(page);
		if (id.startsWith("m:")) return id;
		await answerAndNext(page);
	}
	throw new Error("no Mistake Drill in the Session");
}

test("002 US1.2 drill.mistake-board: the position before the Mistake, from the Player's side, the Player to move", async ({
	browser,
}) => {
	test.setTimeout(150_000);
	const { page } = await newPlayer(browser, "boardview", app.usersGroup);
	const errors = collectErrors(page);
	await sessionWithMistakes(page);
	const id = await untilMistake(page);
	const mistake = await mistakeOf(id);

	const board = page.getByTestId("drill-board");
	await expect(board).toHaveAttribute("data-fen", mistake.fen);
	await expect(board).toHaveAttribute("data-orientation", mistake.colour);
	expect(mistake.fen.split(" ")[1]).toBe(
		mistake.colour === "white" ? "w" : "b",
	);
	// From the Player's side: their back rank is at the bottom of the board.
	const rank = mistake.colour === "white" ? "1" : "8";
	const a = await board.locator(`[data-square="a${rank}"]`).boundingBox();
	const top = await board
		.locator(`[data-square="a${rank === "1" ? "8" : "1"}"]`)
		.boundingBox();
	expect(a && top && a.y > top.y).toBe(true);
	expect(errors).toEqual([]);
});

test("002 US1.5 solve.shows-line: after an answer the best line plays on the board, with the Game's move and its chess.com link, and no explanation", async ({
	browser,
}) => {
	test.setTimeout(150_000);
	const { page } = await newPlayer(browser, "showline", app.usersGroup);
	const errors = collectErrors(page);
	await sessionWithMistakes(page);
	const id = await untilMistake(page);
	const mistake = await mistakeOf(id);

	await playMove(page, someMove(await playerTurn(page)));
	const verdict = page.getByTestId("drill-verdict");
	await expect(verdict).toBeVisible();
	await expect(verdict).toHaveText(/^(Solved|Not solved)$/);

	const line = mistake.pv.length > 0 ? mistake.pv : [mistake.best];
	await expect(page.getByTestId("drill-best-line")).toHaveAttribute(
		"data-line",
		line.join(" "),
	);
	// The line is played out on the board, to its last position.
	const end = new Chess(mistake.fen);
	for (const uci of line)
		end.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
	await expect(page.getByTestId("drill-board")).toHaveAttribute(
		"data-fen",
		end.fen(),
		{ timeout: 20_000 },
	);
	await expect(page.getByTestId("drill-game-move")).toHaveAttribute(
		"data-uci",
		mistake.played,
	);
	await expect(page.getByTestId("drill-game-link")).toHaveAttribute(
		"href",
		mistake.url,
	);
	// solve.no-explanations: the verdict holds moves, never prose about the position.
	const text = (await page.getByTestId("drill-player").innerText()).trim();
	expect(text).not.toMatch(
		/because|threat|idea|explanation|weak|plan|attack|defend/i,
	);
	expect(errors).toEqual([]);
});
