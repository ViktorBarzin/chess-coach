import { expect, type Page, test } from "@playwright/test";
import { Chess } from "chess.js";

import {
	addAnswer,
	answerAndNext,
	boardFen,
	importPuzzles,
	playerTurn,
	playMove,
	tapHint,
	tapReset,
	tapShowAnswer,
} from "./fixtures";
import { deviceLog } from "./offline";
import {
	openingPlayer,
	openPosition,
	playerMove,
	READY_MS,
	sessionDrillIds,
} from "./repertoire-helpers";

/**
 * Opening Drills in the Session (spec 003, User Story 2), with the real
 * on-device engine. Three of White's Repertoire moves are made due, 1.e4,
 * the move after 1.e4 e5 and the one after the reply to that, so one line
 * from move 1 holds three Player moves. The tests play that line in order:
 * the first move right, the second after a wrong Try and a Hint, then a
 * Reset, the line again from move 1, and Show answer at the third.
 */
test.use({ viewport: { width: 390, height: 844 } });
test.describe.configure({ mode: "serial", timeout: 120_000 });

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

let page: Page;
let errors: string[];
let playerId: string;
let first: { uci: string; drillId: string };
let second: { uci: string; drillId: string };
let reply: string;
let third: { uci: string; drillId: string };
let target: string[];

test.beforeAll(async ({ browser }) => {
	test.setTimeout(READY_MS + 120_000);
	await importPuzzles();
	({ page, playerId, errors } = await openingPlayer(browser, "openingdrill"));
	await openPosition(page, "white", []);
	first = await playerMove(page);
	await openPosition(page, "white", [first.uci, "e7e5"]);
	second = await playerMove(page);
	// The opponent's reply the Repertoire lists first, then the Player's move after it.
	await openPosition(page, "white", [first.uci, "e7e5", second.uci]);
	const replyButton = page
		.locator('[data-testid^="reply-"]:not([data-testid^="reply-remove-"])')
		.first();
	reply = ((await replyButton.getAttribute("data-testid")) ?? "").slice(
		"reply-".length,
	);
	await openPosition(page, "white", [first.uci, "e7e5", second.uci, reply]);
	third = await playerMove(page);
	// One Good Answer a month ago: all three are due today by the scheduler.
	const monthAgo = new Date(Date.now() - 30 * 86400_000).toISOString();
	for (const m of [first, second, third])
		await addAnswer(playerId, m.drillId, monthAgo, "good");

	await page.goto("/session");
	await expect
		.poll(() => sessionDrillIds(page), { timeout: 60_000, intervals: [2_000] })
		.toContain(third.drillId);
	await page.getByTestId("session-start").click();
	// Other Drills may come first; answer them until the line is on the board.
	const current = page.getByTestId("session-current");
	for (let i = 0; i < 40; i++) {
		await expect(current).toBeVisible();
		if ((await current.getAttribute("data-kind")) === "opening-line") break;
		await answerAndNext(page);
	}
	await expect(current).toHaveAttribute("data-kind", "opening-line");
	// New Opening Drills may add lines; play those until the one through the due moves.
	target = [first.uci, "e7e5", second.uci, reply, third.uci];
	for (let i = 0; i < 10; i++) {
		const moves =
			(await page.getByTestId("line-player").getAttribute("data-line")) ?? "";
		if (moves.startsWith(target.join(" "))) break;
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

/** This device's own Answers to `drillId`, oldest first, as saved in its log. */
async function ownAnswers(drillId: string): Promise<Record<string, unknown>[]> {
	const log = await deviceLog(page, playerId);
	return log
		.filter(
			(e) => e.kind === "answer" && e.own && e.payload.drillId === drillId,
		)
		.sort((a, b) => a.madeAt.localeCompare(b.madeAt))
		.map((e) => e.payload as Record<string, unknown>);
}

/** The squares a Hint marks on the board now. */
async function hintSquares(): Promise<[string, string]> {
	const board = page.getByTestId("drill-board");
	return [
		(await board.getAttribute("data-hint-from")) ?? "",
		(await board.getAttribute("data-hint-to")) ?? "",
	];
}

test.afterAll(async () => {
	await page?.context().close();
});

test("003 US2.1 opening-drill.cover-due: the Session plays one line from move 1 that covers both due moves", async () => {
	const line = page.getByTestId("line-player");
	await expect(line).toBeVisible();
	const moves = ((await line.getAttribute("data-line")) ?? "").split(" ");
	expect(moves.slice(0, 5)).toEqual(target);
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

test("003 US2.3 opening-drill.solve: a first Try that is the Repertoire move is Solved, saved Good at once, and the line goes on", async () => {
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
	await expect
		.poll(() => ownAnswers(first.drillId))
		.toEqual([
			expect.objectContaining({
				moves: [first.uci],
				solved: true,
				grade: "good",
				rule: "none",
			}),
		]);
});

test("003 US2.7 opening-drill.wrong-try: another move is taken back, the board stays, the Repertoire move is not revealed, and the Answer is saved Again at once", async () => {
	const before = await playerTurn(page, "white");
	// 2.Nc3 against 2.Nf3 (or the reverse): a sound move the engine rates close.
	const wrong = second.uci === "b1c3" ? "g1f3" : "b1c3";
	await playMove(page, wrong);
	await expect(page.getByTestId("drill-try-message")).toHaveText(
		"Not your repertoire move. Try again.",
	);
	await expect(page.getByTestId("drill-board")).toHaveAttribute(
		"data-fen",
		before,
	);
	await expect(page.getByTestId("line-expected")).toHaveCount(0);
	await expect(page.getByTestId("line-gap")).toHaveCount(0);
	expect(await hintSquares()).toEqual(["", ""]);
	await expect
		.poll(() => ownAnswers(second.drillId))
		.toEqual([
			expect.objectContaining({
				moves: [wrong],
				solved: false,
				grade: "again",
				rule: "none",
				wrongTry: true,
			}),
		]);
	// The real on-device engine finds the Try within 5 points of the Repertoire move.
	await expect(page.getByTestId("line-good-move")).toHaveText(
		"A good move, but not your repertoire move.",
		{ timeout: 60_000 },
	);
});

test("003 US2.8 opening-drill.hint: after the wrong Try, Hint marks the piece, then its target square, and playing the move keeps the grade Again", async () => {
	const before = await boardFen(page);
	await tapHint(page);
	expect(await hintSquares()).toEqual([second.uci.slice(0, 2), ""]);
	await tapHint(page);
	expect(await hintSquares()).toEqual([
		second.uci.slice(0, 2),
		second.uci.slice(2, 4),
	]);
	await expect(page.getByTestId("drill-hint")).toBeDisabled();
	await playMove(page, second.uci);
	await expect(page.getByTestId("drill-board")).not.toHaveAttribute(
		"data-fen",
		before,
	);
	const verdict = page.getByTestId("line-verdict");
	await expect(verdict).toHaveAttribute("data-solved", "false");
	await expect(verdict).toHaveAttribute("data-step", "2");
	// The Answer saved at the wrong Try is the only one.
	expect(await ownAnswers(second.drillId)).toHaveLength(1);
});

test("003 US2.9 opening-drill.reset: Reset part way goes back to the line's first move, the line plays again, and the moves already answered get no second Answer", async () => {
	// The opponent replied; the third move waits.
	await playerTurn(page, "white");
	await expect(page.getByTestId("drill-board")).toHaveAttribute(
		"data-step",
		"4",
	);
	await tapReset(page);
	const board = page.getByTestId("drill-board");
	await expect(board).toHaveAttribute("data-fen", START_FEN);
	await expect(board).toHaveAttribute("data-step", "0");
	expect(await hintSquares()).toEqual(["", ""]);
	await playMove(page, first.uci);
	await playerTurn(page, "white");
	await expect(board).toHaveAttribute("data-step", "2");
	await playMove(page, second.uci);
	await playerTurn(page, "white");
	await expect(board).toHaveAttribute("data-step", "4");
	expect(await ownAnswers(first.drillId)).toHaveLength(1);
	expect(await ownAnswers(second.drillId)).toHaveLength(1);
	expect(await ownAnswers(third.drillId)).toHaveLength(0);
});

test("003 US2.10 opening-drill.show-answer: Show answer plays the Repertoire move, saves Again, and the line goes on to its end", async () => {
	const before = await boardFen(page);
	await tapShowAnswer(page);
	const board = page.getByTestId("drill-board");
	await expect(board).not.toHaveAttribute("data-fen", before);
	// The Repertoire move itself is on the board.
	const expected = new Chess(before);
	expected.move({
		from: third.uci.slice(0, 2),
		to: third.uci.slice(2, 4),
		promotion: third.uci[4],
	});
	expect((await boardFen(page)).split(" ")[0]).toBe(
		expected.fen().split(" ")[0],
	);
	await expect(page.getByTestId("line-verdict")).toHaveAttribute(
		"data-solved",
		"false",
	);
	await expect
		.poll(() => ownAnswers(third.drillId))
		.toEqual([
			expect.objectContaining({
				moves: [],
				solved: false,
				grade: "again",
				rule: "none",
				shown: true,
			}),
		]);
	// The line may go on past the third due move: play its later Player moves
	// right, so they are Solved too.
	const line = (
		(await page.getByTestId("line-player").getAttribute("data-line")) ?? ""
	).split(" ");
	const later = line.filter((_, i) => i % 2 === 0).slice(3);
	for (const uci of later) {
		await playerTurn(page, "white");
		await playMove(page, uci);
	}
	const playerMoves = 3 + later.length;
	await expect(page.getByTestId("line-done")).toHaveText(
		new RegExp(`${1 + later.length} of ${playerMoves} moves Solved`),
	);
	// One Answer per move of the line play, Reset included.
	for (const m of [first, second, third])
		expect(await ownAnswers(m.drillId)).toHaveLength(1);
	expect(errors).toEqual([]);
});
