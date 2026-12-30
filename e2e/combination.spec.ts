import { type Browser, expect, type Page, test } from "@playwright/test";
import { Chess } from "chess.js";

import { COMBO_FIXTURE } from "../scripts/combination-fixture";
import { COMBO_HARD_REASON } from "../src/domain/training-types";
import type { CombinationView } from "../src/lib/views";
import {
	boardFen,
	collectErrors,
	combinationOf,
	currentDrill,
	endDrill,
	lineMoveNow,
	type MistakeRow,
	mistakeOf,
	playerTurn,
	playMove,
	seedCombinationPlayer,
	signedInPage,
	someMove,
	tapHint,
	tapShowAnswer,
	wrongMoveOf,
} from "./fixtures";
import { deviceLog } from "./offline";

/**
 * Spec 002 US6 and US7 on the Combination fixture (scripts/combination-fixture.ts):
 * a Mistake Drill whose stored checks hold a 3-move line, where the fake
 * engine's checks make only the line's move right at moves 2 and 3, and
 * `altMove2` is a right move at move 2 off the line that the browser's own
 * engine judges from there (ADR 0004).
 */
test.use({ viewport: { width: 390, height: 844 } });

/** The real Stockfish lite runs in the page; give it time on a loaded machine. */
const ENGINE_MS = 60_000;

interface OnBoard {
	page: Page;
	playerId: string;
	id: string;
	mistake: MistakeRow;
	combination: CombinationView;
	errors: string[];
}

async function comboOnBoard(browser: Browser, name: string): Promise<OnBoard> {
	const player = await seedCombinationPlayer(name, { copies: 1 });
	const page = await signedInPage(browser, player.email, "/session");
	await page.setViewportSize({ width: 390, height: 844 });
	const errors = collectErrors(page);
	await page.getByTestId("session-start").click();
	const { id } = await currentDrill(page);
	expect(player.drillIds).toContain(id);
	const mistake = await mistakeOf(id);
	const combination = await combinationOf(id);
	if (!combination) throw new Error(`${id} has no Combination checks`);
	expect(combination.length).toBe(3);
	return { page, playerId: player.playerId, id, mistake, combination, errors };
}

/** The Drill's half-moves along the stored line: the first move, then each reply and line move. */
function lineOf(o: OnBoard): string[] {
	const line = [o.mistake.best];
	for (const step of o.combination.steps) line.push(step.reply, step.lineMove);
	return line;
}

function positions(fen: string, moves: readonly string[]): string[] {
	const chess = new Chess(fen);
	const out = [chess.fen()];
	for (const m of moves) {
		chess.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] });
		out.push(chess.fen());
	}
	return out;
}

/** Play the move to find now on the stored line, and wait until the board moves on. */
async function playLineMove(o: OnBoard): Promise<void> {
	await playerTurn(o.page);
	await expect(o.page.getByTestId("drill-show-answer")).toBeEnabled();
	const before = await boardFen(o.page);
	await playMove(o.page, await lineMoveNow(o.page, o.mistake, o.combination));
	await expect.poll(() => boardFen(o.page)).not.toBe(before);
}

async function answersOf(o: OnBoard): Promise<Record<string, unknown>[]> {
	return (await deviceLog(o.page, o.playerId))
		.filter((e) => e.kind === "answer" && e.payload.drillId === o.id)
		.map((e) => e.payload as Record<string, unknown>);
}

const prompt = (page: Page) => page.getByTestId("drill-prompt");
const moveCount = (page: Page) => page.getByTestId("drill-move-count");

test("002 US6.1 combo.after-first-move US6.2 combo.within-5-points US6.4 combo.grade: the whole line found at the first Try is Solved, graded Good", async ({
	browser,
}) => {
	test.setTimeout(150_000);
	const o = await comboOnBoard(browser, "comboline");
	const { page } = o;
	const side = o.mistake.colour === "white" ? "White" : "Black";
	await expect(moveCount(page)).toHaveText(/Move 1 of 3/);
	await playLineMove(o);
	// The reply from the line, then the next move to find.
	await expect(page.getByTestId("drill-board")).toHaveAttribute(
		"data-last-move",
		o.combination.steps[0]?.reply ?? "",
	);
	await expect(prompt(page)).toHaveText(`Find ${side}'s next move`);
	await expect(moveCount(page)).toHaveText(/Move 2 of 3/);
	await playLineMove(o);
	await expect(moveCount(page)).toHaveText(/Move 3 of 3/);
	await playLineMove(o);
	const verdict = page.getByTestId("drill-verdict");
	await expect(verdict).toHaveText("Solved");
	await expect(page.getByTestId("drill-grade")).toHaveAttribute(
		"data-grade",
		"good",
	);
	await expect(page.getByTestId("answer-saved")).toBeVisible();
	const answers = await answersOf(o);
	expect(answers).toHaveLength(1);
	expect(answers[0]).toMatchObject({
		solved: true,
		grade: "good",
		combo: { asked: 3, slipAt: null, slip: null, offLine: false },
	});
	expect(o.errors).toEqual([]);
});

test("002 US6.3 combo.off-line outcome.combination-verdict: a right move off the line is answered and judged by the browser's own engine, within a second with the CPU slowed 4 times", async ({
	browser,
}) => {
	test.setTimeout(240_000);
	const o = await comboOnBoard(browser, "combooff");
	const { page } = o;
	await playLineMove(o);
	await playerTurn(page);
	await expect(page.getByTestId("drill-show-answer")).toBeEnabled();
	const before = await boardFen(page);
	await playMove(page, COMBO_FIXTURE.altMove2);
	// Right by the stored scores, off the line: the device engine replies.
	await expect
		.poll(() => boardFen(page), { timeout: ENGINE_MS })
		.not.toBe(before);
	await expect(page.getByTestId("drill-try-message")).toHaveCount(0);
	await expect(moveCount(page)).toHaveText(/Move 3 of 3/, {
		timeout: ENGINE_MS,
	});
	// The search of move 3 is ready: Show answer and Hint have their move.
	await expect(page.getByTestId("drill-show-answer")).toBeEnabled({
		timeout: ENGINE_MS,
	});
	await expect(page.getByTestId("drill-thinking")).toHaveCount(0);

	// outcome.combination-verdict, on a mid-range phone: the CPU 4 times slower.
	const cdp = await page.context().newCDPSession(page);
	await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
	const fen = await playerTurn(page);
	const started = Date.now();
	await playMove(page, someMove(fen));
	const verdict = page.getByTestId("drill-verdict");
	const wrong = page.getByTestId("drill-try-message");
	await expect(verdict.or(wrong)).toBeVisible({ timeout: ENGINE_MS });
	const ms = Date.now() - started;
	await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
	expect(ms).toBeLessThan(1_000);

	const answers = await answersOf(o);
	expect(answers[0]).toMatchObject({
		combo: expect.objectContaining({ offLine: true }),
	});
	expect(o.errors).toEqual([]);
});

test("002 US6.7 combo.hint combo.verdict: a Hint at a later move marks the piece, then its square, and the Combination ends Solved, graded Hard", async ({
	browser,
}) => {
	test.setTimeout(150_000);
	const o = await comboOnBoard(browser, "combohint");
	const { page } = o;
	const board = page.getByTestId("drill-board");
	await playLineMove(o);
	await playLineMove(o);
	// Move 3.
	await playerTurn(page);
	await expect(moveCount(page)).toHaveText(/Move 3 of 3/);
	const move3 = o.combination.steps[1]?.lineMove ?? "";
	await tapHint(page);
	await expect(board).toHaveAttribute("data-hint-from", move3.slice(0, 2));
	await expect(board).toHaveAttribute("data-hint-to", "");
	await tapHint(page);
	await expect(board).toHaveAttribute("data-hint-to", move3.slice(2, 4));
	await playLineMove(o);
	await expect(page.getByTestId("drill-verdict")).toHaveText("Solved");
	await expect(page.getByTestId("drill-grade")).toHaveAttribute(
		"data-grade",
		"hard",
	);
	await expect(page.getByTestId("drill-verdict-reason")).toHaveText(
		COMBO_HARD_REASON,
	);
	const answers = await answersOf(o);
	expect(answers).toHaveLength(1);
	expect(answers[0]).toMatchObject({
		solved: true,
		grade: "hard",
		combo: { asked: 3, slipAt: 3, slip: "hint", offLine: false },
	});
	expect(o.errors).toEqual([]);
});

test("002 review.best-named layout.no-scroll: a right first move that is not the best, then Show answer twice, names the best move inside the status line, with the Hard reason, and Next on screen", async ({
	browser,
}) => {
	test.setTimeout(240_000);
	const o = await comboOnBoard(browser, "combobest");
	const { page } = o;
	await playerTurn(page);
	await expect(page.getByTestId("drill-show-answer")).toBeEnabled();
	// Qc1 mates in 6: right, but not Qb1, so the Drill goes on off the line.
	await playMove(page, "h1c1");
	await endDrill(page);
	await expect(page.getByTestId("drill-verdict-reason")).toHaveText(
		COMBO_HARD_REASON,
	);
	await expect(page.getByTestId("drill-best-named")).toHaveAttribute(
		"data-uci",
		COMBO_FIXTURE.first,
	);
	// toBeVisible passes on text a clipped box hides: check the boxes.
	const status = page.getByTestId("drill-status");
	const best = await page.getByTestId("drill-best-named").boundingBox();
	const box = await status.boundingBox();
	if (!best || !box) throw new Error("not on screen");
	expect(best.y).toBeGreaterThanOrEqual(box.y - 1);
	expect(best.y + best.height).toBeLessThanOrEqual(box.y + box.height + 1);
	expect(await status.evaluate((e) => e.scrollHeight <= e.clientHeight)).toBe(
		true,
	);
	await expect(page.getByTestId("drill-next")).toBeInViewport({ ratio: 1 });
	await expect(page.getByTestId("review-back")).toBeInViewport({ ratio: 1 });
	expect(o.errors).toEqual([]);
});

test("002 US6.6 combo.show-answer: Show answer in the middle of a Combination plays only that move, the opponent replies and the Player goes on", async ({
	browser,
}) => {
	test.setTimeout(150_000);
	const o = await comboOnBoard(browser, "comboshow");
	const { page } = o;
	const board = page.getByTestId("drill-board");
	await playLineMove(o);
	await playerTurn(page);
	await expect(page.getByTestId("drill-show-answer")).toBeEnabled();
	await tapShowAnswer(page);
	await expect(page.getByTestId("drill-verdict")).toHaveCount(0);
	// Only move 2, then the reply into move 3.
	await expect(board).toHaveAttribute(
		"data-last-move",
		o.combination.steps[1]?.reply ?? "",
		{ timeout: 20_000 },
	);
	await expect(moveCount(page)).toHaveText(/Move 3 of 3/);
	await playLineMove(o);
	await expect(page.getByTestId("drill-verdict")).toHaveText("Not solved");
	await expect(page.getByTestId("drill-grade")).toHaveAttribute(
		"data-grade",
		"hard",
	);
	const answers = await answersOf(o);
	expect(answers).toHaveLength(1);
	expect(answers[0]).toMatchObject({
		solved: false,
		grade: "hard",
		combo: { asked: 3, slipAt: 2, slip: "shown", offLine: false },
	});
	// Show answer at a later move is a slip of the Combination, not of the first move.
	expect(answers[0]?.shown).toBeUndefined();
	expect(o.errors).toEqual([]);
});

test.describe("the Review of a Combination", () => {
	test.describe.configure({ mode: "serial", timeout: 150_000 });
	let o: OnBoard;
	let at: string[];
	let drill: string[];

	test.beforeAll(async ({ browser }) => {
		test.setTimeout(150_000);
		o = await comboOnBoard(browser, "comboreview");
		await playLineMove(o);
		await playLineMove(o);
		await playLineMove(o);
		await expect(o.page.getByTestId("drill-verdict")).toHaveText("Solved");
		drill = lineOf(o);
		at = positions(o.mistake.fen, drill);
	});

	test.afterAll(async () => {
		await o?.page.context().close();
	});

	const board = () => o.page.getByTestId("drill-board");
	const current = () =>
		o.page.locator('[data-testid="review-move"][aria-current="step"]');
	const next = () => o.page.getByTestId("drill-next");

	test("002 US7.1 review.at-end: the Review opens at the final position with its move highlighted, and nothing moves for 10 seconds", async () => {
		await expect(board()).toHaveAttribute("data-fen", at[drill.length] ?? "");
		await expect(current()).toHaveAttribute("data-index", String(drill.length));
		await o.page.waitForTimeout(10_000);
		await expect(board()).toHaveAttribute("data-fen", at[drill.length] ?? "");
	});

	test("002 US7.2 review.step: Back steps one half-move at a time, the opponent's replies included, and the list follows", async () => {
		await expect(next()).toBeInViewport({ ratio: 1 });
		await o.page.getByTestId("review-back").click();
		await expect(board()).toHaveAttribute(
			"data-fen",
			at[drill.length - 1] ?? "",
		);
		await expect(current()).toHaveAttribute(
			"data-index",
			String(drill.length - 1),
		);
		await o.page.getByTestId("review-back").click();
		await expect(board()).toHaveAttribute(
			"data-fen",
			at[drill.length - 2] ?? "",
		);
		await o.page.getByTestId("review-forward").click();
		await o.page.getByTestId("review-forward").click();
		await expect(board()).toHaveAttribute("data-fen", at[drill.length] ?? "");
	});

	test("002 US7.4 review.replay: Replay shows the Drill's start, and each Forward then plays one half-move", async () => {
		await o.page.getByTestId("review-replay").click();
		await expect(board()).toHaveAttribute("data-fen", o.mistake.fen);
		await o.page.getByTestId("review-forward").click();
		await expect(board()).toHaveAttribute("data-fen", at[1] ?? "");
		await expect(board()).toHaveAttribute("data-last-move", drill[0] ?? "");
		await o.page.waitForTimeout(2_000);
		await expect(board()).toHaveAttribute("data-fen", at[1] ?? "");
	});

	test("002 US7.5 review.move-list: a tap on a move shows the position after it", async () => {
		await o.page.locator('[data-testid="review-move"][data-index="3"]').click();
		await expect(board()).toHaveAttribute("data-fen", at[3] ?? "");
		await expect(current()).toHaveAttribute("data-index", "3");
	});

	test("002 US7.6 review.next: Next is on screen through the Review, and one tap moves on", async () => {
		await expect(next()).toBeInViewport({ ratio: 1 });
		await next().click();
		await expect(
			o.page
				.getByTestId("session-current")
				.or(o.page.getByTestId("session-done")),
		).toBeVisible();
		await expect(o.page.getByTestId("drill-verdict")).toHaveCount(0);
		expect(o.errors).toEqual([]);
	});
});

test("002 US7.3 review.continuation: Forward at the Drill's last move steps into the engine's continuation, after a divider in the move list", async ({
	browser,
}) => {
	test.setTimeout(150_000);
	const o = await comboOnBoard(browser, "combotail");
	const { page } = o;
	const board = page.getByTestId("drill-board");
	// A wrong first Try, then the first move: no Combination follows, and
	// the stored line goes on from the position after it.
	await playerTurn(page);
	await playMove(page, wrongMoveOf(o.mistake));
	await expect(page.getByTestId("drill-try-message")).toBeVisible();
	await playLineMove(o);
	await expect(page.getByTestId("drill-verdict")).toHaveText("Not solved");
	const line = lineOf(o);
	const at = positions(o.mistake.fen, line);
	await expect(board).toHaveAttribute("data-fen", at[1] ?? "");
	await expect(page.getByTestId("review-divider")).toBeVisible();
	await expect(page.getByTestId("review-move")).toHaveCount(line.length);
	// Forward steps over the opponent's reply too, one half-move per tap.
	await page.getByTestId("review-forward").click();
	await expect(board).toHaveAttribute("data-fen", at[2] ?? "");
	await expect(
		page.locator('[data-testid="review-move"][aria-current="step"]'),
	).toHaveAttribute("data-index", "2");
	await page.getByTestId("review-forward").click();
	await expect(board).toHaveAttribute("data-fen", at[3] ?? "");
	await expect(page.getByTestId("drill-next")).toBeInViewport({ ratio: 1 });
	expect(o.errors).toEqual([]);
});
