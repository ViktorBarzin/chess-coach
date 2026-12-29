import { expect, type Page, test } from "@playwright/test";
import { Chess, type Move } from "chess.js";

import { app } from "../src/app.config";
import {
	answerAndNext,
	currentDrill,
	FIXTURE_PUZZLES,
	next,
	playerTurn,
	playMove,
	puzzlePlayer,
} from "./fixtures";

test.use({ viewport: { width: 390, height: 844 } });

/** The real Stockfish lite runs in the page; give it time on a loaded machine. */
const ENGINE_MS = 60_000;

const uci = (m: Move) => m.from + m.to + (m.promotion ?? "");

/** After the move, can the side to move take any piece? */
function hangs(chess: Chess, move: Move): boolean {
	chess.move(move);
	const hanging = chess.moves({ verbose: true }).some((m) => m.captured);
	chess.undo();
	return hanging;
}

/** A move that keeps the win: mate if there is one, else one that leaves nothing en prise and is no stalemate. */
function winningMove(fen: string): string {
	const chess = new Chess(fen);
	const moves = chess.moves({ verbose: true });
	const mate = moves.find((m) => m.san.endsWith("#"));
	if (mate) return uci(mate);
	const safe = moves.find((m) => {
		if (hangs(chess, m)) return false;
		chess.move(m);
		const stalemate = chess.isStalemate();
		chess.undo();
		return !stalemate;
	});
	if (!safe) throw new Error(`no safe move in ${fen}`);
	return uci(safe);
}

/** A move that leaves the queen where the bare king takes it. */
function blunder(fen: string): string {
	const chess = new Chess(fen);
	const moves = chess.moves({ verbose: true });
	const gift = moves.find((m) => m.piece === "q" && hangs(chess, m));
	return uci(gift ?? (moves[0] as Move));
}

/** Answer Drills until a fixture crushing endgame is on the board. */
async function untilCrushing(page: Page): Promise<string> {
	for (let i = 0; i < 12; i++) {
		const { id } = await currentDrill(page);
		if (id.startsWith("p:e2eCrush")) return id;
		await answerAndNext(page);
	}
	throw new Error("no crushing endgame puzzle in the Session");
}

/** Solve the crushing puzzle, then play the play-out with `pick` until the verdict. */
async function playOut(
	page: Page,
	pick: (fen: string) => string,
): Promise<void> {
	const { id } = await currentDrill(page);
	const solution = FIXTURE_PUZZLES[id]?.moves[1] ?? "";
	await playerTurn(page);
	await playMove(page, solution);
	const playout = page.getByTestId("drill-playout");
	await expect(playout).toBeVisible({ timeout: ENGINE_MS });
	const verdict = page.getByTestId("drill-verdict");
	const board = page.getByTestId("drill-board");
	for (let made = 0; made <= 15; made++) {
		// Either the verdict, or White to move after `made` play-out moves.
		let state = "";
		await expect
			.poll(
				async () => {
					if (await verdict.isVisible()) state = "verdict";
					else {
						const fen = (await board.getAttribute("data-fen")) ?? "";
						const moves = (await playout.getAttribute("data-moves")) ?? "";
						const count = moves === "" ? 0 : moves.split(" ").length;
						state = fen.split(" ")[1] === "w" && count === made ? fen : "";
					}
					return state;
				},
				{ timeout: ENGINE_MS },
			)
			.not.toBe("");
		if (state === "verdict") return;
		await playMove(page, pick(state));
	}
	await expect(verdict).toBeVisible({ timeout: ENGINE_MS });
}

test("002 US2.3 focus-rule.missed-wins-playout: with Missed Wins, a Solving move into a won position goes on as a play-out against the device engine", async ({
	browser,
}) => {
	test.setTimeout(240_000);
	const { page, errors } = await puzzlePlayer(
		browser,
		"playout",
		app.usersGroup,
		"missed_wins",
	);
	await page.getByTestId("session-start").click();
	const id = await untilCrushing(page);
	await playerTurn(page);
	await playMove(page, FIXTURE_PUZZLES[id]?.moves[1] ?? "");

	// No verdict yet: the play-out starts and the engine answers on the device.
	const playout = page.getByTestId("drill-playout");
	await expect(playout).toBeVisible({ timeout: ENGINE_MS });
	await expect(playout).toContainText("of 15 moves");
	await expect(page.getByTestId("drill-verdict")).toHaveCount(0);
	const before = await playerTurn(page, "white");
	// The engine played Black's reply: the bare king moved.
	expect(new Chess(before).get("e6")?.type).not.toBe("k");
	// The reply is marked on the board and the prompt hands the turn back.
	await expect(page.getByTestId("drill-board")).toHaveAttribute(
		"data-last-move",
		/^e6/,
	);
	await expect(page.getByTestId("drill-prompt")).toHaveText(
		"Your move as White: reach 90% within 15 moves",
	);
	expect(errors).toEqual([]);
});

test("002 US2.4 focus-rule.missed-wins-playout: reaching 90% within 15 moves Solves the Drill, and losing the win does not", async ({
	browser,
}) => {
	test.setTimeout(300_000);
	const { page, errors } = await puzzlePlayer(
		browser,
		"convert",
		app.usersGroup,
		"missed_wins",
	);
	await page.getByTestId("session-start").click();

	await untilCrushing(page);
	await playOut(page, winningMove);
	const verdict = page.getByTestId("drill-verdict");
	await expect(verdict).toHaveText("Solved");
	await expect(verdict).toHaveAttribute("data-solved", "true");
	await next(page);

	await untilCrushing(page);
	await playOut(page, blunder);
	await expect(verdict).toHaveText("Not solved", { timeout: ENGINE_MS });
	await expect(verdict).toHaveAttribute("data-solved", "false");
	expect(errors).toEqual([]);
});
