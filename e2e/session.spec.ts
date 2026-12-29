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

/**
 * The best line a Mistake Drill plays when it ends: the stored line when it
 * starts with the move the Drill judges best, else that move alone.
 */
function lineOf(mistake: MistakeRow): string[] {
	const best = bestMoveScore(mistake.moveEvals, mistake.colour).uci;
	return mistake.pv[0] === best ? mistake.pv : [best];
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

test("002 US1.13 solve.line-on-end drill.game-context solve.no-explanations: a right move plays the best line from the start, with the Game's move and its chess.com link, and no explanation", async ({
	browser,
}) => {
	test.setTimeout(150_000);
	const { page } = await newPlayer(browser, "showline", app.usersGroup);
	const errors = collectErrors(page);
	await sessionWithMistakes(page);
	const id = await untilMistake(page);
	const mistake = await mistakeOf(id);

	await playMove(page, rightMoveOf(mistake));
	const verdict = page.getByTestId("drill-verdict");
	await expect(verdict).toHaveText("Solved");
	await expect(page.getByTestId("drill-try-message")).toHaveCount(0);

	const line = lineOf(mistake);
	await expect(page.getByTestId("drill-best-line")).toHaveAttribute(
		"data-line",
		line.join(" "),
	);
	// The line is played out on the board, to its last position.
	await expect(page.getByTestId("drill-board")).toHaveAttribute(
		"data-fen",
		positions(mistake.fen, line).at(-1) ?? "",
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
	await expect(page.getByTestId("drill-best-line")).toHaveCount(0);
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
	await expect(page.getByTestId("drill-verdict")).toHaveText("Not solved");
	await expect(board).toHaveAttribute(
		"data-fen",
		positions(mistake.fen, lineOf(mistake)).at(-1) ?? "",
		{ timeout: 20_000 },
	);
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

test("002 US1.11 solve.reset US1.12 solve.show-answer: Reset mid puzzle goes back to its start, and Show answer plays the solution from there, not Solved", async ({
	browser,
}) => {
	test.setTimeout(150_000);
	const { page, playerId, errors } = await puzzlePlayer(
		browser,
		"resetmate",
		app.usersGroup,
		null,
	);
	await page.getByTestId("session-start").click();
	for (let i = 0; i < 10; i++) {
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
	await expect(page.getByTestId("drill-best-line")).toHaveAttribute(
		"data-line",
		puzzle.moves.slice(1).join(" "),
	);
	await expect(board).toHaveAttribute("data-fen", at.at(-1) ?? "", {
		timeout: 20_000,
	});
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
			await playMove(page, rightMoveOf(mistake));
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
