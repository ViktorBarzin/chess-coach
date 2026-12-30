/**
 * Helpers of the spec 004 specs: a Player seeded like a real one after a
 * full Backfill (scripts/seed-offline.ts), signed in on a device that keeps
 * its storage, made Ready Offline, then cut off with `context.setOffline`.
 * The device store is read straight from IndexedDB (plan 004, "Device
 * store"): database `chess-coach-<player id>`, stores `log`, `games`, `meta`.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type BrowserContext,
	chromium,
	expect,
	type Page,
	type TestInfo,
} from "@playwright/test";
import { Chess, type Move } from "chess.js";

import type { SeededOfflinePlayer } from "../scripts/seed-offline";
import { app } from "../src/app.config";
import type { Candidate } from "../src/domain/types";
import {
	addUser,
	call,
	currentDrill,
	endDrill,
	FIXTURE_PUZZLES,
	freshEmail,
	playerTurn,
	playLine,
	playMove,
	someMove,
} from "./fixtures";

/** A 300-Game mirror over a loaded machine; outcome.ready-in-5min allows 5 minutes. */
export const READY_MS = 300_000;
/** Seeding 300 Games took 150 s on the loaded devvm. */
export const SEED_MS = 300_000;
/** The device engine on a loaded machine. */
export const ENGINE_MS = 60_000;
/** `log.auto-send`, `outcome.sync-1min`. */
export const SYNC_MS = 60_000;

export interface OfflinePlayer {
	email: string;
	playerId: string;
	username: string;
	seeded: SeededOfflinePlayer;
}

/** A mock Authentik user with a Backfill's worth of data on the server. */
export async function offlinePlayer(
	name: string,
	o: {
		games?: number;
		mistakesPerGame?: number;
		focus?: Candidate | null;
		answers?: number;
		/** False leaves the shared puzzle table alone (see seed-offline.ts). */
		puzzles?: boolean;
	} = {},
): Promise<OfflinePlayer> {
	const email = freshEmail(name);
	const playerId = await addUser(email, [app.usersGroup]);
	const username = `off${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
	const seeded = (await call("/seed-offline-player", {
		playerId,
		username,
		games: o.games ?? 300,
		mistakesPerGame: o.mistakesPerGame ?? 4,
		focus: o.focus ?? null,
		answers: o.answers ?? 300,
		puzzles: o.puzzles ?? true,
	})) as SeededOfflinePlayer;
	return { email, playerId, username, seeded };
}

/**
 * Let the origin keep its storage, as Chrome does for an installed app.
 * Headless Chromium refuses `navigator.storage.persist()` on its own, and
 * Playwright's grantPermissions has no such permission, so this goes
 * through CDP for the context's own browser context. The CDP session stays
 * attached for the context's life.
 */
export async function grantLastingStorage(
	context: BrowserContext,
	page: Page,
	origin: string,
): Promise<void> {
	const cdp = await context.newCDPSession(page);
	const { targetInfo } = (await cdp.send("Target.getTargetInfo")) as {
		targetInfo: { browserContextId?: string };
	};
	await cdp.send("Browser.grantPermissions", {
		permissions: ["durableStorage"],
		origin,
		browserContextId: targetInfo.browserContextId,
	});
	// No detach: Chromium drops a session's permission overrides with it.
}

export function originOf(testInfo: TestInfo): string {
	const base = testInfo.project.use.baseURL;
	if (!base) throw new Error("no baseURL");
	return new URL(base).origin;
}

/** A fresh device: a new context with the service worker allowed. */
export async function newDevice(
	browser: import("@playwright/test").Browser,
): Promise<BrowserContext> {
	return browser.newContext({
		serviceWorkers: "allow",
		viewport: { width: 390, height: 844 },
	});
}

/**
 * A device whose storage lives in a directory, so a closed browser opens
 * again with what it stored (US1.3, the two profiles of quickstart steps 4
 * and 5). The directory is under the RAM TMPDIR playwright.config.ts sets.
 */
export async function persistentDevice(
	testInfo: TestInfo,
	dir?: string,
): Promise<{ context: BrowserContext; dir: string }> {
	const userDataDir = dir ?? mkdtempSync(join(tmpdir(), "cc-offline-profile-"));
	const use = testInfo.project.use;
	const context = await chromium.launchPersistentContext(userDataDir, {
		args: use.launchOptions?.args ?? ["--ignore-certificate-errors"],
		baseURL: use.baseURL,
		ignoreHTTPSErrors: true,
		serviceWorkers: "allow",
		viewport: { width: 390, height: 844 },
	});
	return { context, dir: userDataDir };
}

/** Sign in on `context` through the mock provider, landing on `path`. */
export async function signInOn(
	context: BrowserContext,
	testInfo: TestInfo,
	email: string,
	path = "/session",
): Promise<Page> {
	const page = context.pages()[0] ?? (await context.newPage());
	await grantLastingStorage(context, page, originOf(testInfo));
	await call("/login-as", { username: email });
	await page.goto(`/api/auth/start?return=${encodeURIComponent(path)}`);
	await expect(page).toHaveURL(new RegExp(`${path.replace("/", "\\/")}$`));
	return page;
}

/** The Ready Offline indicator in the header. */
export function indicator(page: Page) {
	return page.getByTestId("ready-offline");
}

export async function untilReady(
	page: Page,
	timeout = READY_MS,
): Promise<void> {
	try {
		await expect(indicator(page)).toHaveAttribute("data-ready", "true", {
			timeout,
		});
	} catch (error) {
		// Say what the device still lacks, from its own panel.
		await indicator(page).click();
		const missing = await page
			.getByTestId("ready-missing")
			.innerText({ timeout: 5_000 })
			.catch(() => "(no panel)");
		throw new Error(`not Ready Offline after ${timeout} ms: ${missing}`, {
			cause: error,
		});
	}
}

/** Everything in a device store, read in the page. */
async function readStore<T>(
	page: Page,
	playerId: string,
	store: string,
	keys: boolean,
): Promise<T[]> {
	return page.evaluate(
		async ({ name, store, keys }) => {
			const db = await new Promise<IDBDatabase>((resolve, reject) => {
				const open = indexedDB.open(name);
				open.onsuccess = () => resolve(open.result);
				open.onerror = () => reject(open.error);
			});
			try {
				if (!db.objectStoreNames.contains(store)) return [];
				const tx = db.transaction(store, "readonly");
				const os = tx.objectStore(store);
				const req = keys ? os.getAllKeys() : os.getAll();
				return await new Promise<unknown[]>((resolve, reject) => {
					req.onsuccess = () => resolve(req.result as unknown[]);
					req.onerror = () => reject(req.error);
				});
			} finally {
				db.close();
			}
		},
		{ name: `chess-coach-${playerId}`, store, keys },
	) as Promise<T[]>;
}

export interface DeviceEntry {
	id: string;
	kind: "answer" | "repertoire_edit" | "setting";
	madeAt: string;
	deviceId: string;
	state: "unsent" | "sent" | "rejected";
	own: boolean;
	payload: {
		drillId?: string;
		positionKey?: string;
		op?: string;
		uci?: string;
	};
}

/** The device's log (`log` store). */
export function deviceLog(
	page: Page,
	playerId: string,
): Promise<DeviceEntry[]> {
	return readStore<DeviceEntry>(page, playerId, "log", false);
}

/** The Game ids the device holds (`games` store). */
export function deviceGameIds(page: Page, playerId: string): Promise<string[]> {
	return readStore<string>(page, playerId, "games", true);
}

/** The keys of the Drills on the device (spec 004 `drills` store). */
export function deviceDrillKeys(
	page: Page,
	playerId: string,
): Promise<string[]> {
	return readStore<string>(page, playerId, "drills", true);
}

/** The server's log_entry rows of a Player. */
export async function serverLog(
	playerId: string,
): Promise<{ count: number; byKind: Record<string, number>; ids: string[] }> {
	return (await call("/log-count", { playerId })) as {
		count: number;
		byKind: Record<string, number>;
		ids: string[];
	};
}

/** The sync status's count of entries waiting to be sent. */
export async function pendingCount(page: Page): Promise<number> {
	// Shown only while something waits.
	const pending = page.getByTestId("sync-pending");
	if ((await pending.count()) === 0) return 0;
	const text = (await pending.textContent()) ?? "";
	const n = /\d+/.exec(text)?.[0];
	return n === undefined ? 0 : Number(n);
}

/** Open today's Session and put its next Drill on the board. */
export async function startSession(page: Page): Promise<void> {
	if (!page.url().endsWith("/session")) await page.goto("/session");
	const current = page.getByTestId("session-current");
	const start = page.getByTestId("session-start");
	await expect(current.or(start)).toBeVisible({ timeout: 30_000 });
	if (await start.isVisible()) await start.click();
	await expect(current).toBeVisible();
}

/** What is on the board: an Opening line, or one Drill by its kind. */
export async function itemKind(
	page: Page,
): Promise<"opening-line" | "mistake" | "puzzle" | "opening"> {
	const current = page.getByTestId("session-current");
	if ((await current.getAttribute("data-kind")) === "opening-line")
		return "opening-line";
	const { id } = await currentDrill(page);
	return id.startsWith("m:")
		? "mistake"
		: id.startsWith("p:")
			? "puzzle"
			: "opening";
}

async function itemKey(page: Page): Promise<string> {
	const current = page.getByTestId("session-current");
	if ((await current.count()) === 0) return "none";
	return [
		await current.getAttribute("data-drill-id"),
		await current.getAttribute("data-reason"),
		await current.getAttribute("data-line-index"),
	].join("/");
}

/** Click Next and wait until another item, or the done screen, replaces this one. */
export async function nextItem(page: Page): Promise<void> {
	const before = await itemKey(page);
	await page.getByTestId("drill-next").click();
	await expect.poll(() => itemKey(page)).not.toBe(before);
}

const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const uci = (m: Move) => m.from + m.to + (m.promotion ?? "");

/** A move that keeps a won position: mate, else one that leaves no piece to take. */
export function keepWinning(fen: string): string {
	const chess = new Chess(fen);
	const moves = chess.moves({ verbose: true });
	const mate = moves.find((m) => m.san.endsWith("#"));
	if (mate) return uci(mate);
	const risk = (m: Move) => {
		chess.move(m);
		const worst = Math.max(
			0,
			...chess
				.moves({ verbose: true })
				.map((r) => (r.captured ? (VALUE[r.captured] ?? 0) : 0)),
		);
		const stalemate = chess.isStalemate();
		chess.undo();
		return stalemate ? 100 : worst;
	};
	const best = [...moves].sort((a, b) => risk(a) - risk(b))[0];
	if (!best) throw new Error(`no legal move in ${fen}`);
	return uci(best);
}

/**
 * Play the Missed Win Drill on the board: Nxg5 Solves it, the play-out
 * starts against the device engine, and safe moves keep the win until the
 * verdict. Returns the verdict's data-solved.
 */
export async function playMissedWin(page: Page, best: string): Promise<string> {
	await playerTurn(page);
	await playMove(page, best);
	const playout = page.getByTestId("drill-playout");
	await expect(playout).toBeVisible({ timeout: ENGINE_MS });
	const verdict = page.getByTestId("drill-verdict");
	const board = page.getByTestId("drill-board");
	const colour = (await board.getAttribute("data-orientation")) ?? "white";
	const side = colour === "white" ? "w" : "b";
	for (let made = 0; made <= 15; made++) {
		let state = "";
		await expect
			.poll(
				async () => {
					if (await verdict.isVisible()) state = "verdict";
					else {
						const fen = (await board.getAttribute("data-fen")) ?? "";
						const moves = (await playout.getAttribute("data-moves")) ?? "";
						const count = moves === "" ? 0 : moves.split(" ").length;
						state = fen.split(" ")[1] === side && count === made ? fen : "";
					}
					return state;
				},
				{ timeout: ENGINE_MS },
			)
			.not.toBe("");
		if (state === "verdict") break;
		await playMove(page, keepWinning(state));
	}
	await expect(verdict).toBeVisible({ timeout: ENGINE_MS });
	return (await verdict.getAttribute("data-solved")) ?? "";
}

/**
 * Answer what is on the board and wait for its verdict, without moving on:
 * an Opening line to its end with the Repertoire moves, a fixture puzzle
 * with its solution, anything else with legal moves (a play-out is
 * stopped). The seeded Players' puzzles are real lichess ones of several
 * moves, and a legal move picked blind is sometimes the right one: the
 * puzzle then goes on, so this keeps moving until the verdict comes. A
 * wrong Try is taken back (`solve.wrong-try`), so Show answer ends it.
 * Returns the Drill ID and kind.
 */
export async function answerCurrent(
	page: Page,
): Promise<{ id: string; kind: Awaited<ReturnType<typeof itemKind>> }> {
	const kind = await itemKind(page);
	const { id } = await currentDrill(page);
	if (kind === "opening-line") {
		await playLine(page);
		return { id, kind };
	}
	const puzzle = FIXTURE_PUZZLES[id];
	if (puzzle) {
		for (let i = 1; i < puzzle.moves.length; i += 2) {
			await playerTurn(page);
			await playMove(page, puzzle.moves[i] ?? "");
		}
	}
	const verdict = page.getByTestId("drill-verdict");
	const stop = page.getByTestId("drill-playout-stop");
	const tryMessage = page.getByTestId("drill-try-message");
	if (!puzzle) {
		const board = page.getByTestId("drill-board");
		const side =
			(await board.getAttribute("data-orientation")) === "black" ? "b" : "w";
		for (let made = 0; ; made++) {
			if (made > 20) throw new Error(`no verdict after ${made} moves on ${id}`);
			const before = await playerTurn(page);
			const move = someMove(before);
			await playMove(page, move);
			const mine = new Chess(before);
			mine.move({
				from: move.slice(0, 2),
				to: move.slice(2, 4),
				promotion: move[4],
			});
			let state = "";
			await expect
				.poll(
					async () => {
						if ((await verdict.isVisible()) || (await stop.isVisible()))
							state = "answered";
						// A wrong Try is taken back (solve.wrong-try): Show answer ends it.
						else if (await tryMessage.isVisible()) state = "wrong";
						else {
							// The puzzle answered the right move with its reply.
							const fen = (await board.getAttribute("data-fen")) ?? "";
							state =
								fen !== before &&
								fen !== mine.fen() &&
								fen.split(" ")[1] === side
									? "again"
									: "";
						}
						return state;
					},
					{ timeout: ENGINE_MS },
				)
				.not.toBe("");
			if (state === "answered") break;
			// A wrong Try, or a right first move that went on into a
			// Combination (002 `combo.after-first-move`): Show answer ends it.
			if (state === "wrong" || kind === "mistake") break;
		}
	}
	await endDrill(page);
	return { id, kind };
}

/** Answer Drills (never an Opening line) until `count` Answers are saved on the device. */
export async function answerDrills(
	page: Page,
	count: number,
): Promise<string[]> {
	await startSession(page);
	const ids: string[] = [];
	for (let i = 0; ids.length < count && i < count + 20; i++) {
		const kind = await itemKind(page);
		if (kind === "opening-line") {
			await answerCurrent(page);
		} else {
			const { id } = await answerCurrent(page);
			await expect(
				page.getByTestId("session-current").getByTestId("answer-saved"),
			).toBeVisible();
			ids.push(id);
		}
		await nextItem(page);
	}
	expect(ids).toHaveLength(count);
	return ids;
}

/** Follow `moves` in `colour`'s tree on the Repertoire page (as repertoire-helpers). */
export async function openRepertoirePosition(
	page: Page,
	colour: "white" | "black",
	moves: readonly string[],
): Promise<void> {
	await page.goto(`/repertoire?colour=${colour}`);
	const position = page.getByTestId("repertoire-position");
	for (const m of moves) {
		await expect(position).toBeVisible();
		const before = await position.getAttribute("data-key");
		const own = page.locator(
			`[data-testid="repertoire-move"]:has([data-uci="${m}"])`,
		);
		if ((await own.count()) > 0) await own.click();
		else await page.getByTestId(`reply-${m}`).click();
		await expect(position).not.toHaveAttribute("data-key", before ?? "");
	}
	await expect(position).toBeVisible();
}

/** The Player's move in the open Repertoire position. */
export async function repertoireMove(page: Page): Promise<string> {
	const move = page.locator('[data-testid="repertoire-move"] [data-uci]');
	await expect(move).toBeVisible();
	return (await move.getAttribute("data-uci")) ?? "";
}

/** Replace the Player's move in the open position, as the Repertoire page does it. */
export async function replaceMove(page: Page, uciMove: string): Promise<void> {
	await page.getByTestId("edit-replace").click();
	await page.getByTestId(`pick-${uciMove}`).click();
	await expect(
		page.getByTestId("edit-no-loss").or(page.getByTestId("edit-loss")),
	).toBeVisible({ timeout: ENGINE_MS });
	await page.getByTestId("edit-confirm").click();
	await expect.poll(() => repertoireMove(page)).toBe(uciMove);
}
