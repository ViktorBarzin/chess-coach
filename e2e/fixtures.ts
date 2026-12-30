import { type Browser, expect, type Page } from "@playwright/test";
import { Chess } from "chess.js";

import { app } from "../src/app.config";
import { judgeMistake } from "../src/domain/solve";
import { type MoveScore, SOLVE_POINTS } from "../src/domain/training-types";
import type { Candidate } from "../src/domain/types";
import type { CombinationView } from "../src/lib/views";

const control = `http://127.0.0.1:${process.env.E2E_CONTROL_PORT}`;

export async function call(
	path: string,
	body: Record<string, unknown> = {},
): Promise<unknown> {
	const res = await fetch(`${control}${path}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
	if (!res.ok)
		throw new Error(`${path} answered ${res.status}: ${await res.text()}`);
	const value = await res.json();
	if (value && typeof value === "object" && "controlError" in value)
		throw new Error(`${path} failed: ${value.controlError}`);
	return value;
}

/** A mock Authentik user; returns its uid, which is the OIDC `sub` and the Player id. */
export async function addUser(
	username: string,
	groups: string[],
): Promise<string> {
	const { uid } = (await call("/user", { username, groups })) as {
		uid: string;
	};
	return uid;
}

/** Errors a page logs; a server-only module in the client bundle shows up here. */
export function collectErrors(page: Page): string[] {
	const errors: string[] = [];
	page.on("pageerror", (err) => errors.push(err.message));
	page.on("console", (msg) => {
		if (msg.type() === "error") errors.push(msg.text());
	});
	return errors;
}

/** A fresh browser context signed in as `username` through the mock provider. */
export async function signedInPage(
	browser: Browser,
	username: string,
	path = "/",
): Promise<Page> {
	const context = await browser.newContext();
	const page = await context.newPage();
	await call("/login-as", { username });
	await page.goto(`/api/auth/start?return=${encodeURIComponent(path)}`);
	return page;
}

const chesscomControl = `http://127.0.0.1:${process.env.E2E_CHESSCOM_PORT}/_control`;

/** Drive the fake chess.com (scripts/fake-chesscom.ts): add-game, fail, reset. */
export async function chesscom(
	path: "add-game" | "fail" | "reset",
	body: Record<string, unknown> = {},
): Promise<void> {
	const res = await fetch(`${chesscomControl}/${path}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
	if (!res.ok) throw new Error(`fake chess.com ${path} answered ${res.status}`);
}

/** The requests the fake chess.com has answered, oldest first. */
export async function chesscomRequests(): Promise<
	{ path: string; status: number; startedAt: number; endedAt: number }[]
> {
	return (await fetch(`${chesscomControl}/requests`)).json() as Promise<
		{ path: string; status: number; startedAt: number; endedAt: number }[]
	>;
}

/** A username's Games in the order their Analysis finished. */
export async function analysedOrder(
	username: string,
): Promise<{ id: string; endTime: string; finishedAt: string }[]> {
	return (await call("/analysed-order", { username })) as {
		id: string;
		endTime: string;
		finishedAt: string;
	}[];
}

/** A username's rating after each imported Game, oldest first. */
export async function ratings(
	username: string,
): Promise<{ timeClass: "blitz" | "rapid"; rating: number }[]> {
	return (await call("/ratings", { username })) as {
		timeClass: "blitz" | "rapid";
		rating: number;
	}[];
}

/** An email no other test uses, so each test gets a fresh Player. */
export function freshEmail(name: string): string {
	return `${name}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@example.com`;
}

/**
 * A new Player, signed in. With open sign-up Authentik's enrollment puts
 * every new account in the users group at once (signup.open), so the mock
 * user starts in it.
 */
export async function newPlayer(
	browser: Browser,
	name: string,
	usersGroup: string,
): Promise<{ page: Page; email: string; playerId: string }> {
	const email = freshEmail(name);
	const playerId = await addUser(email, [usersGroup]);
	const page = await signedInPage(browser, email);
	await page.setViewportSize({ width: 390, height: 844 });
	return { page, email, playerId };
}

/** Link a chess.com username from the home page's form. */
export async function linkFromHome(
	page: Page,
	username: string,
): Promise<void> {
	await page.getByLabel("chess.com username").fill(username);
	await page.getByRole("button", { name: "Link account" }).click();
}

/** A chess.com player only this test uses, with `count` Games on the fake. */
export async function chesscomPlayer(count: number): Promise<string> {
	const username = `e2e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
	await call("/chesscom-player", { username, count });
	return username;
}

/** Import a lichess puzzle CSV through the real import; harmless to repeat. */
export async function importPuzzles(
	file = "e2e/fixtures/puzzles.csv",
): Promise<{ read: number; kept: number }> {
	return (await call("/import-puzzles", { file })) as {
		read: number;
		kept: number;
	};
}

/** Write one of a Player's settings, as the Settings and Focus pages do. */
export async function setSetting(
	playerId: string,
	key: string,
	value: unknown,
): Promise<void> {
	await call("/set-setting", { playerId, key, value });
}

/**
 * `count` Games the Player just finished on chess.com (each ended 60 s
 * ago). With `stale` the cron checks for them within a minute; without it
 * only a tap on "Check for new Games" finds them (005).
 */
export async function newChesscomGames(
	username: string,
	playerId: string,
	count = 1,
	stale = true,
): Promise<{ urls: string[]; gameIds: string[] }> {
	const { urls, gameIds } = (await call("/new-chesscom-game", {
		username,
		playerId,
		count,
		stale,
	})) as { urls: string[]; gameIds: string[] };
	return { urls, gameIds };
}

/** Make chess.com's backoff run `seconds` from now; 0 clears it. Clear it in a finally. */
export async function chesscomBackoff(
	seconds: number,
): Promise<{ delayedUntil: string | null }> {
	return (await call("/chesscom-backoff", { seconds })) as {
		delayedUntil: string | null;
	};
}

/** Set when the Player last tapped "Check for new Games"; null clears it (005 check.cooldown). */
export async function checkRequested(
	playerId: string,
	username: string,
	secondsAgo: number | null,
): Promise<void> {
	await call("/check-requested", { playerId, username, secondsAgo });
}

export interface ImportCheckRow {
	id: string;
	startedBy: "app" | "player";
	startedAt: string;
	finishedAt: string | null;
	failedAt: string | null;
	failure: string | null;
	/** The new Games the check found. */
	gameIds: string[];
}

/** A username's Import Checks, newest first (005). */
export async function importChecks(
	username: string,
): Promise<ImportCheckRow[]> {
	return (await call("/import-checks", { username })) as ImportCheckRow[];
}

/**
 * Stage a Game's Analysis as Waiting (`queued`) or Analysing (`running`,
 * `pliesDone` positions searched, started `startedSecondsAgo` ago). Pause
 * the engine first, or it finishes the Game meanwhile.
 */
export async function analysisProgress(
	gameId: string,
	state: "queued" | "running",
	pliesDone = 0,
	startedSecondsAgo = 0,
): Promise<void> {
	await call("/analysis-progress", {
		gameId,
		state,
		pliesDone,
		startedSecondsAgo,
	});
}

/** Subscribe a device of the Player to notifications, with no browser; returns its endpoint. */
export async function pushSubscribe(playerId: string): Promise<string> {
	const { endpoint } = (await call("/push-subscribe", { playerId })) as {
		endpoint: string;
	};
	return endpoint;
}

export interface RecordedPush {
	payload: { kind?: string; title: string; body: string; url: string };
	at: string;
}

/** The notifications one device was sent, oldest first (005). */
export async function pushesTo(endpoint: string): Promise<RecordedPush[]> {
	return (await call("/pushes", { endpoint })) as RecordedPush[];
}

/** Hold or release the fake engine, so no Game finishes Analysis meanwhile. */
export async function engine(paused: boolean): Promise<void> {
	await call("/engine", { paused });
}

export interface MistakeRow {
	fen: string;
	colour: "white" | "black";
	played: string;
	best: string;
	url: string;
	pv: string[];
	/** The stored score of every legal move in the position (001 `move_eval`). */
	moveEvals: MoveScore[];
}

/**
 * A legal move that is not right (`solve.within-5-points`): the one that
 * loses the most, so the Try is wrong whatever the scores' rounding.
 */
export function wrongMoveOf(m: MistakeRow): string {
	let worst: { uci: string; gap: number } | null = null;
	for (const e of m.moveEvals) {
		const { gap } = judgeMistake(m.moveEvals, e.uci, m.colour);
		if (gap > SOLVE_POINTS && (worst === null || gap > worst.gap))
			worst = { uci: e.uci, gap };
	}
	if (worst === null)
		throw new Error(
			`no move more than ${SOLVE_POINTS} points worse in ${m.fen}`,
		);
	return worst.uci;
}

/** The engine's best move, which is always right. */
export function rightMoveOf(m: MistakeRow): string {
	return m.best;
}

/** The Mistake a Mistake Drill ID (`m:<gameId>:<ply>`) names. */
export async function mistakeOf(drillId: string): Promise<MistakeRow> {
	const [, gameId, ply] = drillId.split(":");
	return (await call("/mistake", { gameId, ply: Number(ply) })) as MistakeRow;
}

/** The hand-made puzzles of e2e/fixtures/puzzles.csv, by Drill ID. */
export const FIXTURE_PUZZLES: Record<string, { fen: string; moves: string[] }> =
	{
		"p:e2eMate1": {
			fen: "6k1/p4ppp/8/8/8/8/5PPP/4R1K1 b - - 0 1",
			moves: ["a7a6", "e1e8"],
		},
		"p:e2eMate2": {
			fen: "6k1/p4ppp/8/8/8/8/5PPP/4R1K1 b - - 0 1",
			moves: ["a7a6", "e1e8"],
		},
		"p:e2eCrush1": {
			fen: "3r4/8/4k3/8/Q7/8/8/7K b - - 0 1",
			moves: ["d8d4", "a4d4"],
		},
		"p:e2eCrush2": {
			fen: "3r4/8/4k3/8/Q7/8/8/7K b - - 0 1",
			moves: ["d8d4", "a4d4"],
		},
		// Three Player moves: a double check, a queen sacrifice and a smothered mate.
		"p:e2eMate3": {
			fen: "r4rk1/pp3Npp/2p5/q7/8/1Q6/PPP2PPP/R3R1K1 b - - 0 1",
			moves: ["a5b6", "f7h6", "g8h8", "b3g8", "f8g8", "h6f7"],
		},
	};

/** The Drill on the board now: its ID and why it is in the Session. */
export async function currentDrill(
	page: Page,
): Promise<{ id: string; reason: string }> {
	const current = page.getByTestId("session-current");
	await expect(current).toBeVisible();
	return {
		id: (await current.getAttribute("data-drill-id")) ?? "",
		reason: (await current.getAttribute("data-reason")) ?? "",
	};
}

/** The position on the Drill board. */
export async function boardFen(page: Page): Promise<string> {
	return (await page.getByTestId("drill-board").getAttribute("data-fen")) ?? "";
}

/** Wait until the Drill board waits for the Player's move, and return that position. */
export async function playerTurn(page: Page, colour?: string): Promise<string> {
	const board = page.getByTestId("drill-board");
	await expect
		.poll(async () => {
			const fen = (await board.getAttribute("data-fen")) ?? "";
			const side = (await board.getAttribute("data-orientation")) ?? colour;
			return fen.split(" ")[1] === (side === "black" ? "b" : "w");
		})
		.toBe(true);
	return boardFen(page);
}

/** Play a move by clicking its squares, as a Player taps them. */
export async function playMove(page: Page, uci: string): Promise<void> {
	const board = page.getByTestId("drill-board");
	await board.locator(`[data-square="${uci.slice(0, 2)}"]`).click();
	await board.locator(`[data-square="${uci.slice(2, 4)}"]`).click();
	if (uci.length === 5) await page.getByTestId(`promote-${uci[4]}`).click();
}

/** Any legal move in `fen`, in UCI. */
export function someMove(fen: string): string {
	const move = new Chess(fen).moves({ verbose: true })[0];
	if (!move) throw new Error(`no legal move in ${fen}`);
	return move.from + move.to + (move.promotion ?? "");
}

/** Play an Opening line's Player moves to its end, as the Repertoire gives them. */
export async function playLine(page: Page): Promise<void> {
	const line = page.getByTestId("line-player");
	const moves = ((await line.getAttribute("data-line")) ?? "").split(" ");
	const colour =
		(await page.getByTestId("drill-board").getAttribute("data-orientation")) ??
		"white";
	for (let i = colour === "white" ? 0 : 1; i < moves.length; i += 2) {
		await playerTurn(page, colour);
		await playMove(page, moves[i] ?? "");
	}
	// The line ends in its Review (003 `opening-drill.review`).
	await expect(page.getByTestId("review-moves")).toBeVisible();
	await expect(page.getByTestId("drill-next")).toBeVisible();
}

/**
 * Answer the Drill on the board and move on: an Opening line to its end
 * with the Repertoire moves (a new Player's first Repertoire build can put
 * one in the Session), a fixture puzzle with its solution, anything else
 * with any legal move. Returns the Drill's ID.
 */
export async function answerAndNext(page: Page): Promise<string> {
	const { id } = await currentDrill(page);
	const current = page.getByTestId("session-current");
	if ((await current.getAttribute("data-kind")) === "opening-line") {
		await playLine(page);
		await next(page);
		return id;
	}
	const puzzle = FIXTURE_PUZZLES[id];
	if (puzzle) {
		for (let i = 1; i < puzzle.moves.length; i += 2) {
			await playerTurn(page);
			await playMove(page, puzzle.moves[i] ?? "");
		}
	} else {
		await playMove(page, someMove(await playerTurn(page)));
	}
	const verdict = page.getByTestId("drill-verdict");
	const stop = page.getByTestId("drill-playout-stop");
	const tryMessage = page.getByTestId("drill-try-message");
	// A right first move may go on into a Combination: the reply, or the
	// device engine thinking about it, shows in the status line. In a puzzle
	// the move played may happen to be right: the reply comes and the count
	// moves on to the next move.
	const combo = page
		.getByTestId("drill-combo-good")
		.or(page.getByTestId("drill-thinking"))
		.or(
			page.getByTestId("drill-move-count").filter({ hasText: /^Move [2-9]/ }),
		);
	await expect(verdict.or(stop).or(tryMessage).or(combo).first()).toBeVisible({
		timeout: 20_000,
	});
	if (await stop.isVisible()) await stop.click();
	// A Try is taken back, or a right move went on into a Combination:
	// Show answer ends the Drill, one move at a time in a Combination.
	await endDrill(page);
	await next(page);
	return id;
}

/**
 * End the Drill on the board: Show answer until its Review opens. At the
 * first move it ends the Drill; at a later Combination move it plays that
 * move and the reply, so it may take one tap per move (002
 * `combo.show-answer`). A play-out is stopped.
 */
export async function endDrill(page: Page): Promise<void> {
	const verdict = page.getByTestId("drill-verdict");
	const stop = page.getByTestId("drill-playout-stop");
	const show = page.getByTestId("drill-show-answer");
	for (let i = 0; i < 6; i++) {
		await expect(verdict.or(stop).or(show)).toBeVisible({ timeout: 30_000 });
		if (await verdict.isVisible()) return;
		if (await stop.isVisible()) {
			await stop.click();
			continue;
		}
		// Show answer waits while the app replies or the device engine thinks.
		await expect(show.or(verdict)).toBeEnabled({ timeout: 60_000 });
		if (await verdict.isVisible()) return;
		const before = await boardFen(page);
		await show.click();
		await expect
			.poll(
				async () =>
					(await verdict.isVisible()) || (await boardFen(page)) !== before,
				{
					timeout: 30_000,
				},
			)
			.toBe(true);
	}
	await expect(verdict).toBeVisible({ timeout: 30_000 });
}

/** A Player with Mistake Drills whose Combination checks hold COMBO_FIXTURE's line. */
export interface CombinationPlayer {
	email: string;
	playerId: string;
	username: string;
	/** The Drills of the copies of COMBO_FIXTURE, in the order they were seeded. */
	drillIds: string[];
}

/**
 * A new Player with `copies` Mistake Drills of the Combination fixture
 * (scripts/combination-fixture.ts) and no other Drill, through the stack's
 * `/seed-combination-player`, with `focus` as their Focus.
 */
export async function seedCombinationPlayer(
	name: string,
	o: { copies?: number; focus?: Candidate | null } = {},
): Promise<CombinationPlayer> {
	const email = freshEmail(name);
	const playerId = await addUser(email, [app.usersGroup]);
	const username = `combo${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
	const { drillIds } = (await call("/seed-combination-player", {
		playerId,
		username,
		copies: o.copies ?? 1,
		focus: o.focus ?? null,
	})) as { drillIds: string[] };
	return { email, playerId, username, drillIds };
}

/** The Combination checks the server holds for a Mistake Drill, or null. */
export async function combinationOf(
	drillId: string,
): Promise<CombinationView | null> {
	return (await call("/combination", { drillId })) as CombinationView | null;
}

/**
 * The move to find now in a Mistake Drill with a Combination, on its stored
 * line: the first move for step 0, else the step's line move. Read from the
 * board's `data-step` (the Player move to find, 0 first).
 */
export async function lineMoveNow(
	page: Page,
	mistake: MistakeRow,
	combination: CombinationView | null,
): Promise<string> {
	const step = Number(
		(await page.getByTestId("drill-board").getAttribute("data-step")) ?? "0",
	);
	if (step === 0) return rightMoveOf(mistake);
	const stored = combination?.steps.find((s) => s.step === step + 1);
	if (!stored) throw new Error(`no stored step ${step + 1} for ${mistake.fen}`);
	return stored.lineMove;
}

/**
 * Solve the Mistake Drill on the board along the stored line: the best
 * first move, then each later move of its Combination, until the Review.
 */
export async function solveOnLine(page: Page, drillId: string): Promise<void> {
	const mistake = await mistakeOf(drillId);
	const combination = await combinationOf(drillId);
	const verdict = page.getByTestId("drill-verdict");
	for (let i = 0; i < 3; i++) {
		await expect(verdict.or(page.getByTestId("drill-prompt"))).toBeVisible();
		if (await verdict.isVisible()) return;
		await playerTurn(page);
		if (await verdict.isVisible()) return;
		await expect(page.getByTestId("drill-show-answer")).toBeEnabled();
		const before = await boardFen(page);
		await playMove(page, await lineMoveNow(page, mistake, combination));
		await expect
			.poll(
				async () =>
					(await verdict.isVisible()) || (await boardFen(page)) !== before,
			)
			.toBe(true);
		// The reply comes after the Player's move: wait for the next turn or the end.
		await expect
			.poll(
				async () =>
					(await verdict.isVisible()) ||
					((await page.getByTestId("drill-show-answer").isEnabled()) &&
						(await boardFen(page)) !== before),
				{ timeout: 30_000 },
			)
			.toBe(true);
	}
	await expect(verdict).toBeVisible();
}

/** Tap Hint once: the first tap marks the piece, the second its target square. */
export async function tapHint(page: Page): Promise<void> {
	await page.getByTestId("drill-hint").click();
}

/** Tap Reset: the board goes back to the Drill's (or the line's) start. */
export async function tapReset(page: Page): Promise<void> {
	await page.getByTestId("drill-reset").click();
}

/** Tap Show answer. */
export async function tapShowAnswer(page: Page): Promise<void> {
	await page.getByTestId("drill-show-answer").click();
}

/** Click Next and wait until another item (or the done screen) replaces the Drill. */
export async function next(page: Page): Promise<void> {
	const current = page.getByTestId("session-current");
	const key = async () =>
		(await current.count()) === 0
			? "none"
			: `${await current.getAttribute("data-drill-id")}/${await current.getAttribute("data-reason")}/${await current.getAttribute("data-line-index")}`;
	const before = await key();
	await page.getByTestId("drill-next").click();
	await expect.poll(key).not.toBe(before);
}

/**
 * A new Player linked to the fixture chess.com account with no Games, so
 * their Session is Puzzle Drills near 1500 (`firstrun.puzzle-session`),
 * with `focus` as their Focus override, on today's Session page.
 */
export async function puzzlePlayer(
	browser: Browser,
	name: string,
	usersGroup: string,
	focus: string | null,
	beforeSession?: (page: Page) => Promise<void>,
): Promise<{ page: Page; playerId: string; errors: string[] }> {
	await importPuzzles();
	const { page, playerId } = await newPlayer(browser, name, usersGroup);
	const errors = collectErrors(page);
	await linkFromHome(page, "emptyplayer");
	await expect(page.getByTestId("linked-username")).toHaveText("emptyplayer");
	if (focus) {
		await setSetting(playerId, "focus_override", focus);
		// The Session reads the Focus from the device (spec 004): wait until
		// the device has pulled the setting.
		await page.reload();
		await expect
			.poll(() => deviceSetting(page, playerId, "focus_override"), {
				timeout: 70_000,
			})
			.toBe(focus);
	}
	await beforeSession?.(page);
	await page.goto("/session");
	return { page, playerId, errors };
}

/**
 * The latest value of a setting in the device's log (spec 004 device store,
 * database `chess-coach-<player id>`), by (madeAt, id); undefined if none.
 */
export async function deviceSetting(
	page: Page,
	playerId: string,
	key: string,
): Promise<unknown> {
	return page.evaluate(
		async ({ name, key }) => {
			const db = await new Promise<IDBDatabase>((resolve, reject) => {
				const open = indexedDB.open(name);
				open.onsuccess = () => resolve(open.result);
				open.onerror = () => reject(open.error);
			});
			try {
				if (!db.objectStoreNames.contains("log")) return undefined;
				const req = db.transaction("log").objectStore("log").getAll();
				const all = await new Promise<
					{
						id: string;
						kind: string;
						madeAt: string;
						payload: { key?: string; value?: unknown };
					}[]
				>((resolve, reject) => {
					req.onsuccess = () => resolve(req.result);
					req.onerror = () => reject(req.error);
				});
				const latest = all
					.filter((e) => e.kind === "setting" && e.payload.key === key)
					.sort(
						(a, b) =>
							Date.parse(a.madeAt) - Date.parse(b.madeAt) ||
							a.id.localeCompare(b.id),
					)
					.at(-1);
				return latest?.payload.value;
			} finally {
				db.close();
			}
		},
		{ name: `chess-coach-${playerId}`, key },
	);
}

/** The requests the fake lichess explorer received, oldest first. */
export async function explorerRequests(): Promise<
	{ fen: string; ratings: string; at: string; status: number }[]
> {
	return (await call("/explorer-requests")) as {
		fen: string;
		ratings: string;
		at: string;
		status: number;
	}[];
}

/** Make the next `count` explorer requests answer `status` (a 429, say). */
export async function explorerRefuse(
	status: number,
	count: number,
): Promise<void> {
	await call("/explorer-refuse", { status, count });
}

/** Record one Answer to a Drill, so it falls due by the scheduler's rules. */
export async function addAnswer(
	player: string,
	drillId: string,
	madeAt: string,
	grade: "again" | "hard" | "good",
): Promise<void> {
	await call("/answer", { player, drillId, madeAt, grade });
}

export interface RepertoireBaseRow {
	colour: "white" | "black";
	tree: unknown;
	builtAt: string;
	inputsHash: string;
	seq: number;
}

/** A Player's stored base trees (repertoire_base), White first. */
export async function repertoireBases(
	player: string,
): Promise<RepertoireBaseRow[]> {
	return (await call("/repertoire-base", { player })) as RepertoireBaseRow[];
}
