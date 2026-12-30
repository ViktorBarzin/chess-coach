import { expect, type Page, test } from "@playwright/test";
import { Chess, type Move } from "chess.js";

import { app } from "../src/app.config";
import { judgeMistake } from "../src/domain/solve";
import type { CombinationView } from "../src/lib/views";
import {
	answerAndNext,
	combinationOf,
	currentDrill,
	FIXTURE_PUZZLES,
	lineMoveNow,
	mistakeOf,
	next,
	playerTurn,
	playMove,
	puzzlePlayer,
	seedCombinationPlayer,
	signedInPage,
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
	// Puzzles are ordered by a hash seeded per Player and day, and the
	// Session takes a newer plan at each Next (session.changes-between-drills),
	// so the crushing puzzle can come at any point.
	for (let i = 0; i < 30; i++) {
		if ((await page.getByTestId("session-current").count()) === 0) break;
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
	for (let made = 0; made <= 15; made++) {
		// Either the verdict, or White to move after `made` play-out moves.
		let state = "";
		await expect
			.poll(
				async () => {
					// One read of the page: the play-out row goes when the verdict
					// comes, so separate reads can miss both.
					const now = await page.evaluate(() => {
						const get = (id: string) =>
							document.querySelector(`[data-testid="${id}"]`);
						const shown = get("drill-verdict");
						return {
							verdict: shown?.checkVisibility() === true,
							fen: get("drill-board")?.getAttribute("data-fen") ?? "",
							moves: get("drill-playout")?.getAttribute("data-moves") ?? null,
						};
					});
					if (now.verdict) state = "verdict";
					else {
						const count =
							now.moves === null || now.moves === ""
								? 0
								: now.moves.split(" ").length;
						state =
							now.moves !== null &&
							now.fen.split(" ")[1] === "w" &&
							count === made
								? now.fen
								: "";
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
	test.setTimeout(600_000);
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

/** A right move at the Combination's last step that does not mate (the line's own move mates). */
function lastRightMove(combination: CombinationView | null): string {
	const last = combination?.steps.at(-1);
	if (!last) throw new Error("no Combination steps");
	const right = last.moveEvals
		.filter(
			(m) =>
				m.mate === null && judgeMistake(last.moveEvals, m.uci, "white").right,
		)
		.sort((a, b) => (b.cp ?? 0) - (a.cp ?? 0))[0];
	if (!right) throw new Error("no right move that does not mate");
	return right.uci;
}

test("002 US6.13 combo.playout-after: with Missed Wins, a Combination whose first move wins goes on as a play-out from the Combination's last position", async ({
	browser,
}) => {
	test.setTimeout(240_000);
	const player = await seedCombinationPlayer("comboplayout", {
		copies: 1,
		focus: "missed_wins",
	});
	const page = await signedInPage(browser, player.email, "/session");
	await page.setViewportSize({ width: 390, height: 844 });
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));
	await page.getByTestId("session-start").click();
	const { id } = await currentDrill(page);
	const mistake = await mistakeOf(id);
	const combination = await combinationOf(id);
	const asked = combination?.length ?? 1;
	expect(asked).toBeGreaterThanOrEqual(2);
	const board = page.getByTestId("drill-board");
	const playout = page.getByTestId("drill-playout");
	// Each move on the stored line; no play-out until the last one.
	const lineFens: string[] = [];
	for (let move = 1; move <= asked; move++) {
		const fen = await playerTurn(page);
		await expect(page.getByTestId("drill-show-answer")).toBeEnabled();
		// The last move: a right move that does not mate, so the game goes on.
		const uciMove =
			move === asked
				? lastRightMove(combination)
				: await lineMoveNow(page, mistake, combination);
		const chess = new Chess(fen);
		chess.move({
			from: uciMove.slice(0, 2),
			to: uciMove.slice(2, 4),
			promotion: uciMove[4],
		});
		lineFens.push(chess.fen());
		await playMove(page, uciMove);
		if (move < asked) {
			await expect(playout).toHaveCount(0);
			await expect(board).toHaveAttribute("data-step", String(move), {
				timeout: 20_000,
			});
		}
	}
	// The play-out starts from the Combination's last position: the engine's
	// reply is played from there, and 15 moves count from it.
	await expect(playout).toBeVisible({ timeout: ENGINE_MS });
	await expect(playout).toHaveAttribute("data-moves", "");
	await expect(page.getByTestId("drill-verdict")).toHaveCount(0);
	await playerTurn(page);
	const lastMove = (await board.getAttribute("data-last-move")) ?? "";
	const from = new Chess(lineFens.at(-1));
	from.move({
		from: lastMove.slice(0, 2),
		to: lastMove.slice(2, 4),
		promotion: lastMove[4],
	});
	await expect(board).toHaveAttribute("data-fen", from.fen());
	await page.getByTestId("drill-playout-stop").click();
	await expect(page.getByTestId("drill-verdict")).toHaveText("Not solved");
	// The Review holds the Combination's moves, then the play-out's.
	const moves = page.getByTestId("review-move");
	expect(await moves.count()).toBeGreaterThanOrEqual(2 * asked);
	expect(errors).toEqual([]);
});
