import { expect, type Page, test } from "@playwright/test";

import {
	addAnswer,
	answerAndNext,
	importPuzzles,
	playerTurn,
	playMove,
} from "./fixtures";
import {
	openingPlayer,
	openPosition,
	playerMove,
	READY_MS,
	sessionDrillIds,
} from "./repertoire-helpers";

/**
 * Opening Drills in the Session (spec 003, User Story 2), with the real
 * on-device engine. Two of White's Repertoire moves are made due, 1.e4 and
 * the move after 1.e4 e5, so one line from move 1 covers both.
 */
test.use({ viewport: { width: 390, height: 844 } });
test.describe.configure({ mode: "serial", timeout: 120_000 });

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

let page: Page;
let errors: string[];
let first: { uci: string; drillId: string };
let second: { uci: string; drillId: string };

test.beforeAll(async ({ browser }) => {
	test.setTimeout(READY_MS + 120_000);
	await importPuzzles();
	let playerId: string;
	({ page, playerId, errors } = await openingPlayer(browser, "openingdrill"));
	await openPosition(page, "white", []);
	first = await playerMove(page);
	await openPosition(page, "white", [first.uci, "e7e5"]);
	second = await playerMove(page);
	// One Good Answer a month ago: both are due today by the scheduler.
	const monthAgo = new Date(Date.now() - 30 * 86400_000).toISOString();
	await addAnswer(playerId, first.drillId, monthAgo, "good");
	await addAnswer(playerId, second.drillId, monthAgo, "good");

	await page.goto("/session");
	await expect
		.poll(() => sessionDrillIds(page), { timeout: 60_000, intervals: [2_000] })
		.toContain(second.drillId);
	await page.getByTestId("session-start").click();
	// Other Drills may come first; answer them until the line is on the board.
	const current = page.getByTestId("session-current");
	for (let i = 0; i < 40; i++) {
		await expect(current).toBeVisible();
		if ((await current.getAttribute("data-kind")) === "opening-line") break;
		await answerAndNext(page);
	}
	await expect(current).toHaveAttribute("data-kind", "opening-line");
	// New Opening Drills may add lines; play those until the one through both due moves.
	const target = [first.uci, "e7e5", second.uci].join(" ");
	for (let i = 0; i < 10; i++) {
		const moves =
			(await page.getByTestId("line-player").getAttribute("data-line")) ?? "";
		if (moves.startsWith(target)) break;
		await playLineThrough(page, moves.split(" "));
	}
});

/** Play a White line's Player moves (the even steps), then go on to the next line. */
async function playLineThrough(page: Page, moves: string[]): Promise<void> {
	for (let i = 0; i < moves.length; i += 2) {
		await playerTurn(page, "white");
		await playMove(page, moves[i] ?? "");
	}
	const index = await page
		.getByTestId("session-current")
		.getAttribute("data-line-index");
	await page.getByTestId("drill-next").click();
	await expect(page.getByTestId("session-current")).not.toHaveAttribute(
		"data-line-index",
		index ?? "",
	);
}

test.afterAll(async () => {
	await page?.context().close();
});

test("003 US2.1 opening-drill.cover-due: the Session plays one line from move 1 that covers both due moves", async () => {
	const line = page.getByTestId("line-player");
	await expect(line).toBeVisible();
	const moves = ((await line.getAttribute("data-line")) ?? "").split(" ");
	expect(moves.slice(0, 3)).toEqual([first.uci, "e7e5", second.uci]);
	await expect(page.getByTestId("drill-board")).toHaveAttribute(
		"data-fen",
		START_FEN,
	);
	await expect(page.getByTestId("drill-board")).toHaveAttribute(
		"data-orientation",
		"white",
	);
});

test("003 US2.2 outcome.opponent-reply-fast: the opponent's move from the line is on the board within half a second of the Player's move", async () => {
	// Time the board's position changes in the page, not across the test's round trips.
	await page.evaluate(() => {
		const board = document.querySelector('[data-testid="drill-board"]');
		if (!board) throw new Error("no board");
		const seen: { fen: string; at: number }[] = [];
		(window as unknown as { fens: typeof seen }).fens = seen;
		new MutationObserver(() =>
			seen.push({
				fen: board.getAttribute("data-fen") ?? "",
				at: performance.now(),
			}),
		).observe(board, { attributes: true, attributeFilter: ["data-fen"] });
	});
	await playMove(page, first.uci);
	const fens = async () =>
		page.evaluate(
			() => (window as unknown as { fens: { fen: string; at: number }[] }).fens,
		);
	await expect
		.poll(async () => (await fens()).length)
		.toBeGreaterThanOrEqual(2);
	const [mine, reply] = await fens();
	expect(mine?.fen.split(" ")[1]).toBe("b");
	expect(reply?.fen.split(" ")[1]).toBe("w");
	expect((reply?.at ?? 0) - (mine?.at ?? 0)).toBeLessThan(500);
});

test("003 US2.3 opening-drill.solve: the Repertoire move is Solved and the line goes on", async () => {
	const verdict = page.getByTestId("line-verdict");
	await expect(verdict).toHaveAttribute("data-solved", "true");
	await expect(verdict).toHaveAttribute("data-step", "0");
	const fen = await playerTurn(page, "white");
	expect(
		fen.startsWith("rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w"),
	).toBe(true);
	await expect(page.getByTestId("line-prompt")).toHaveText(
		"Your Repertoire move as White",
	);
});

test("003 US2.4 opening-drill.wrong-move: another move is Not solved, the Repertoire move and the 5-point check show, and the line waits for the Repertoire move", async () => {
	const before = await playerTurn(page, "white");
	const wrong = second.uci === "b1c3" ? "d2d4" : "b1c3";
	await playMove(page, wrong);
	await expect(page.getByTestId("line-verdict")).toHaveAttribute(
		"data-solved",
		"false",
	);
	await expect(page.getByTestId("line-expected")).toHaveAttribute(
		"data-uci",
		second.uci,
	);
	// The real on-device engine checks the move against the Repertoire move.
	const gap = page.getByTestId("line-gap");
	await expect(gap).toHaveAttribute("data-within", /^(true|false)$/, {
		timeout: 60_000,
	});
	await expect(gap).toContainText(/is (not )?within 5 points of it/);
	await expect(page.getByTestId("drill-board")).toHaveAttribute(
		"data-fen",
		before,
	);

	await playMove(page, second.uci);
	const board = page.getByTestId("drill-board");
	await expect(board).not.toHaveAttribute("data-fen", before);
	expect(errors).toEqual([]);
});
