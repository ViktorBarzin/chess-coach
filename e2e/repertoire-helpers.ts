/**
 * Helpers of the Repertoire specs (spec 003): a Player linked to the
 * openingplayer fixture with both trees built, and walking the tree on the
 * Repertoire page.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type Browser, expect, type Page } from "@playwright/test";

import { app } from "../src/app.config";
import { collectErrors, linkFromHome, newPlayer } from "./fixtures";

/**
 * A Backfill of 60 Games with their Mistake checks, then a build that waits
 * on the explorer and the engine. One budget for both: the checks run before
 * Backfill done (queue.mistakes-before-next-game), and the build's position
 * jobs wait for them either way, so the split between the two moves.
 */
export const READY_MS = 240_000;

/**
 * A new Player linked to openingplayer, on /repertoire once both colours'
 * trees hold Opening Drills.
 */
export async function openingPlayer(
	browser: Browser,
	name: string,
): Promise<{ page: Page; playerId: string; errors: string[] }> {
	const { page, playerId } = await newPlayer(browser, name, app.usersGroup);
	const errors = collectErrors(page);
	const deadline = Date.now() + READY_MS;
	await linkFromHome(page, "openingplayer");
	await expect(page.getByTestId("backfill")).toHaveAttribute(
		"data-state",
		"done",
		{ timeout: READY_MS },
	);
	await page.goto("/repertoire");
	await expect
		.poll(
			async () => {
				await page.reload();
				const white = page.getByTestId("repertoire-tree-white");
				const black = page.getByTestId("repertoire-tree-black");
				// The page draws from the device store after the reload.
				await page
					.getByRole("heading", { level: 1, name: "Repertoire" })
					.waitFor();
				if (
					!(await white
						.waitFor({ timeout: 5_000 })
						.then(() => true)
						.catch(() => false))
				)
					return false;
				const drills = async (tab: typeof white) =>
					Number((await tab.getAttribute("data-drills")) ?? "0");
				return (await drills(white)) > 0 && (await drills(black)) > 0;
			},
			{ timeout: Math.max(deadline - Date.now(), 1), intervals: [2_000] },
		)
		.toBe(true);
	return { page, playerId, errors };
}

/** Open `colour`'s tree and follow `moves` from the first move, as a Player taps them. */
export async function openPosition(
	page: Page,
	colour: "white" | "black",
	moves: readonly string[],
): Promise<string> {
	await page.goto(`/repertoire?colour=${colour}`);
	const position = page.getByTestId("repertoire-position");
	for (const uci of moves) {
		await expect(position).toBeVisible();
		const before = await position.getAttribute("data-key");
		const own = page.locator(
			`[data-testid="repertoire-move"]:has([data-uci="${uci}"])`,
		);
		if ((await own.count()) > 0) await own.click();
		else await page.getByTestId(`reply-${uci}`).click();
		await expect(position).not.toHaveAttribute("data-key", before ?? "");
	}
	return (await position.getAttribute("data-key")) ?? "";
}

/** The Player's move in the open position: its UCI, source and Opening Drill ID. */
export async function playerMove(
	page: Page,
): Promise<{ uci: string; source: string; drillId: string }> {
	const move = page.locator('[data-testid="repertoire-move"] [data-uci]');
	await expect(move).toBeVisible();
	return {
		uci: (await move.getAttribute("data-uci")) ?? "",
		source: (await move.getAttribute("data-source")) ?? "",
		drillId: (await move.getAttribute("data-drill-id")) ?? "",
	};
}

/** Reload today's Session page and list the Drill IDs of its items once it is drawn. */
export async function sessionDrillIds(page: Page): Promise<string[]> {
	await page.reload();
	await expect(page.getByTestId("session-progress")).toBeVisible();
	return page
		.getByTestId("session-item")
		.evaluateAll((items) =>
			items.map((i) => i.getAttribute("data-drill-id") ?? ""),
		);
}

interface FixtureGame {
	pgn: string;
}

/**
 * openingplayer's Games as `colour` from the fixture, with the Player's
 * result, and the moves in SAN.
 */
export function fixtureGames(
	colour: "white" | "black",
): { sans: string[]; result: "w" | "d" | "l" }[] {
	const file = resolve(
		import.meta.dirname,
		"../test/fixtures/chesscom/openingplayer.json",
	);
	const data = JSON.parse(readFileSync(file, "utf8")) as {
		months: Record<string, FixtureGame[]>;
	};
	const tag = colour === "white" ? "White" : "Black";
	return Object.values(data.months)
		.flat()
		.filter((g) => g.pgn.includes(`[${tag} "OpeningPlayer"]`))
		.map((g) => {
			const result = /\[Result "([^"]+)"\]/.exec(g.pgn)?.[1] ?? "";
			const won = colour === "white" ? "1-0" : "0-1";
			const movetext = g.pgn.split("\n\n")[1] ?? "";
			const sans = movetext
				.replace(/\{[^}]*\}/g, " ")
				.split(/\s+/)
				.filter((t) => t !== "" && !/^\d+\.(\.\.)?$/.test(t))
				.filter((t) => !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t));
			return {
				sans,
				result: result === won ? "w" : result === "1/2-1/2" ? "d" : "l",
			};
		});
}
