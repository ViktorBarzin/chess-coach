import { expect, type Page, test } from "@playwright/test";
import { Chess } from "chess.js";

import { app } from "../src/app.config";
import { bestMoveScore } from "../src/domain/solve";
import {
	answerAndNext,
	chesscomPlayer,
	collectErrors,
	currentDrill,
	FIXTURE_PUZZLES,
	importPuzzles,
	linkFromHome,
	type MistakeRow,
	mistakeOf,
	newPlayer,
	next,
	playMove,
	puzzlePlayer,
	rightMoveOf,
	solveOnLine,
	tapHint,
	tapReset,
	tapShowAnswer,
	wrongMoveOf,
} from "./fixtures";
import { deviceLog } from "./offline";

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

/** The position after each move of `line` from `fen`, the last one last. */
function positions(fen: string, line: readonly string[]): string[] {
	const chess = new Chess(fen);
	const out = [chess.fen()];
	for (const uci of line) {
		chess.move({
			from: uci.slice(0, 2),
			to: uci.slice(2, 4),
			promotion: uci[4],
		});
		out.push(chess.fen());
	}
	return out;
}

/** The position after the move a Mistake Drill judges best. */
function afterBest(mistake: MistakeRow): string {
	const best = bestMoveScore(mistake.moveEvals, mistake.colour).uci;
	return positions(mistake.fen, [best]).at(-1) ?? "";
}

/** The device's Answers to one Drill, oldest first (spec 004 device log). */
async function deviceAnswers(
	page: Page,
	playerId: string,
	drillId: string,
): Promise<Record<string, unknown>[]> {
	return (await deviceLog(page, playerId))
		.filter((e) => e.kind === "answer" && e.payload.drillId === drillId)
		.sort(
			(a, b) =>
				Date.parse(a.madeAt) - Date.parse(b.madeAt) || a.id.localeCompare(b.id),
		)
		.map((e) => e.payload as Record<string, unknown>);
}

const TRY_AGAIN = "Not the best move. Try again.";

test("002 US1.17 review.at-end drill.game-context solve.no-explanations: the right moves end the Drill in its Review at the final position, with the Game's move and its chess.com link, no explanation, and nothing moves by itself", async ({
	browser,
}) => {
	test.setTimeout(150_000);
	const { page } = await newPlayer(browser, "showline", app.usersGroup);
	const errors = collectErrors(page);
	await sessionWithMistakes(page);
	const id = await untilMistake(page);
	const mistake = await mistakeOf(id);

	// The best first move, then the stored line of a Combination if it has one.
	await solveOnLine(page, id);
	const verdict = page.getByTestId("drill-verdict");
	await expect(verdict).toHaveText("Solved");
	await expect(page.getByTestId("drill-try-message")).toHaveCount(0);
	const board = page.getByTestId("drill-board");
	const final = (await board.getAttribute("data-fen")) ?? "";
	expect(final).not.toBe(mistake.fen);
	// The last move is the one on the board, highlighted in the move list.
	const moves = page.getByTestId("review-move");
	await expect(moves.first()).toBeVisible();
	const current = page.locator(
		'[data-testid="review-move"][aria-current="step"]',
	);
	await expect(current).toHaveCount(1);
	await page.waitForTimeout(3_000);
	await expect(board).toHaveAttribute("data-fen", final);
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

test("002 US1.16 solve.show-answer review.at-end: Show answer at a Mistake Drill's first move plays the engine's best move, ends not Solved, and the Review opens after it", async ({
	browser,
}) => {
	test.setTimeout(150_000);
	const { page, playerId } = await newPlayer(
		browser,
		"showbest",
		app.usersGroup,
	);
	const errors = collectErrors(page);
	await sessionWithMistakes(page);
	const id = await untilMistake(page);
	const mistake = await mistakeOf(id);

	await tapShowAnswer(page);
	await expect(page.getByTestId("drill-verdict")).toHaveText("Not solved");
	await expect(page.getByTestId("drill-board")).toHaveAttribute(
		"data-fen",
		afterBest(mistake),
	);
	await expect(page.getByTestId("review-moves")).toBeVisible();
	await expect(page.getByTestId("answer-saved")).toBeVisible();
	const answers = await deviceAnswers(page, playerId, id);
	expect(answers).toHaveLength(1);
	expect(answers[0]).toMatchObject({
		solved: false,
		grade: "again",
		shown: true,
	});
	expect(errors).toEqual([]);
});

test("002 US1.9 solve.wrong-try US1.10 solve.hint: a wrong move is taken back with no line, then a Hint marks the piece and its square, and the right move ends the Drill Not solved", async ({
	browser,
}) => {
	test.setTimeout(150_000);
	const { page, playerId } = await newPlayer(
		browser,
		"wronghint",
		app.usersGroup,
	);
	const errors = collectErrors(page);
	await sessionWithMistakes(page);
	const id = await untilMistake(page);
	const mistake = await mistakeOf(id);
	const board = page.getByTestId("drill-board");

	await playMove(page, wrongMoveOf(mistake));
	await expect(page.getByTestId("drill-try-message")).toHaveText(TRY_AGAIN);
	await expect(board).toHaveAttribute("data-fen", mistake.fen);
	await expect(page.getByTestId("drill-verdict")).toHaveCount(0);
	await expect(page.getByTestId("review-moves")).toHaveCount(0);
	// The Answer is final at the wrong Try and is saved at once.
	await expect(page.getByTestId("answer-saved")).toBeVisible();

	await tapHint(page);
	await expect(board).toHaveAttribute(
		"data-hint-from",
		mistake.best.slice(0, 2),
	);
	await expect(board).toHaveAttribute("data-hint-to", "");
	await tapHint(page);
	await expect(board).toHaveAttribute("data-hint-to", mistake.best.slice(2, 4));

	await playMove(page, rightMoveOf(mistake));
	// After a wrong first Try no Combination follows (002 US6.10).
	await expect(page.getByTestId("drill-verdict")).toHaveText("Not solved");
	await expect(board).toHaveAttribute("data-fen", afterBest(mistake));
	const answers = await deviceAnswers(page, playerId, id);
	expect(answers).toHaveLength(1);
	expect(answers[0]).toMatchObject({
		moves: [wrongMoveOf(mistake)],
		solved: false,
		grade: "again",
		wrongTry: true,
	});
	expect(errors).toEqual([]);
});

test("002 US1.11 solve.reset US1.16 solve.show-answer US7.7 review.continuation: Reset mid puzzle goes back to its start, Show answer goes at once to the solution's end, not Solved, and Forward there changes nothing", async ({
	browser,
}) => {
	test.setTimeout(400_000);
	const { page, playerId, errors } = await puzzlePlayer(
		browser,
		"resetmate",
		app.usersGroup,
		null,
	);
	await page.getByTestId("session-start").click();
	// Puzzles are ordered by a hash seeded per Player and day, and the
	// Session takes a newer plan at each Next (session.changes-between-drills),
	// so the puzzle can come at any point: answer until it is on the board.
	for (let i = 0; i < 30; i++) {
		if ((await page.getByTestId("session-current").count()) === 0) break;
		if ((await currentDrill(page)).id === "p:e2eMate3") break;
		await answerAndNext(page);
	}
	expect((await currentDrill(page)).id).toBe("p:e2eMate3");
	const puzzle = FIXTURE_PUZZLES["p:e2eMate3"];
	if (!puzzle) throw new Error("no fixture e2eMate3");
	const at = positions(puzzle.fen, puzzle.moves);
	const board = page.getByTestId("drill-board");

	// Two of the three moves found.
	await expect(board).toHaveAttribute("data-fen", at[1] ?? "");
	await playMove(page, "f7h6");
	await expect(board).toHaveAttribute("data-fen", at[3] ?? "");
	await playMove(page, "b3g8");
	await expect(board).toHaveAttribute("data-fen", at[5] ?? "");
	await tapHint(page);
	await expect(board).toHaveAttribute("data-hint-from", "h6");

	await tapReset(page);
	await expect(board).toHaveAttribute("data-fen", at[1] ?? "");
	await expect(board).toHaveAttribute("data-hint-from", "");
	expect(await deviceAnswers(page, playerId, "p:e2eMate3")).toEqual([]);
	// From the first move again.
	await playMove(page, "f7h6");
	await expect(board).toHaveAttribute("data-fen", at[3] ?? "");

	await tapShowAnswer(page);
	await expect(page.getByTestId("drill-verdict")).toHaveText("Not solved");
	// At once, with no playback (`solve.show-answer`).
	await expect(board).toHaveAttribute("data-fen", at.at(-1) ?? "", {
		timeout: 1_000,
	});
	await expect(page.getByTestId("review-move")).toHaveCount(
		puzzle.moves.length - 1,
	);
	// US7.7: a puzzle has no continuation; Forward at its last move changes nothing.
	await expect(page.getByTestId("review-forward")).toBeDisabled();
	await page.getByTestId("review-forward").click({ force: true });
	await expect(board).toHaveAttribute("data-fen", at.at(-1) ?? "");
	await expect(page.getByTestId("review-divider")).toHaveCount(0);
	await expect(page.getByTestId("answer-saved")).toBeVisible();
	const answers = await deviceAnswers(page, playerId, "p:e2eMate3");
	expect(answers).toHaveLength(1);
	expect(answers[0]).toMatchObject({
		solved: false,
		grade: "again",
		shown: true,
		hints: 1,
	});
	expect(answers[0]?.wrongTry).toBeUndefined();
	expect(errors).toEqual([]);
});

test("002 US1.15 solve.first-try answer.when-final: after a wrong first Try and a reload, the Answer stays Again, the Drill counts as answered and comes back once as the retry", async ({
	browser,
}) => {
	test.setTimeout(240_000);
	const { page, playerId } = await newPlayer(
		browser,
		"wrongreload",
		app.usersGroup,
	);
	const errors = collectErrors(page);
	await sessionWithMistakes(page);
	const id = await untilMistake(page);
	const { reason } = await currentDrill(page);
	const mistake = await mistakeOf(id);
	const item = (r: string) =>
		page.locator(
			`[data-testid="session-item"][data-drill-id="${id}"][data-reason="${r}"]`,
		);
	await expect(item(reason)).toHaveAttribute("data-answered", "false");

	await playMove(page, wrongMoveOf(mistake));
	await expect(page.getByTestId("drill-try-message")).toHaveText(TRY_AGAIN);
	await expect(page.getByTestId("answer-saved")).toBeVisible();
	// Saved mid Drill: it counts as answered, and stays on the board until Next.
	await expect(item(reason)).toHaveAttribute("data-answered", "true");
	expect((await currentDrill(page)).id).toBe(id);
	await expect(page.getByTestId("drill-verdict")).toHaveCount(0);

	// Leave before ending the Drill, and come back.
	await page.reload();
	await expect(item(reason)).toHaveAttribute("data-answered", "true");
	await expect(item("retry")).toHaveCount(1);
	await expect(item("retry")).toHaveAttribute("data-answered", "false");
	await page.getByTestId("session-start").click();

	let seen = 0;
	for (let i = 0; i < 40; i++) {
		if ((await page.getByTestId("session-current").count()) === 0) break;
		const current = await currentDrill(page);
		if (current.id === id) {
			seen += 1;
			expect(current.reason).toBe("retry");
			await expect(page.getByTestId("drill-board")).toHaveAttribute(
				"data-fen",
				mistake.fen,
			);
			await solveOnLine(page, id);
			await expect(page.getByTestId("drill-verdict")).toHaveText("Solved");
			await expect(item("retry")).toHaveAttribute("data-answered", "true");
			await next(page);
			continue;
		}
		await answerAndNext(page);
	}
	expect(seen).toBe(1);
	const answers = await deviceAnswers(page, playerId, id);
	expect(answers.map((a) => a.grade)).toEqual(["again", "good"]);
	expect(answers[0]).toMatchObject({ wrongTry: true, solved: false });
	expect(errors).toEqual([]);
});
