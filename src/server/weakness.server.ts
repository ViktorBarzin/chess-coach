/**
 * The Weakness Areas view (`weakness.visible`, US4.6): each candidate's cost
 * per Game over the Player's last 100 Analysed Games, the Game count and the
 * Mistakes behind it. Every read goes through `analysedWindow`, which keeps
 * only the Player's own Games on their active Linked Account and only their
 * own colour (`access.own-data`, `link.switch-keeps-work`).
 */
import { and, desc, eq, inArray, isNotNull, lt } from "drizzle-orm";
import {
	CANDIDATES,
	type Candidate,
	type Colour,
	type CostInput,
	type GameFlag,
} from "#/domain/types";
import { areaCosts } from "#/domain/weakness";
import type { MistakeView, WeaknessView } from "#/lib/views";
import { thresholds } from "#/server/app-settings.server";
import {
	analysis,
	game,
	gameFlag,
	linkedAccount,
	mistake,
	playerGame,
	positionEval,
} from "#/server/db/schema.server";
import type { Db, Tx } from "#/server/db.server";

/** The cost window: the last this many Analysed Games (`weakness.cost`). */
export const WINDOW_GAMES = 100;

/** Later than any Game's end: the window as of now. */
const END_OF_TIME = new Date("9999-01-01T00:00:00Z");

export type AnalysedWindow = CostInput & { gameIds: string[] };

/** Analysed Games with their end time, for callers that slice by week. */
export interface AnalysedGames {
	games: { gameId: string; endTime: Date; flag: GameFlag }[];
	mistakes: CostInput["mistakes"];
}

/**
 * The last `limit` Games of the Player's active Linked Account that ended
 * before `before` and whose Analysis is done and derived, newest first, with
 * their Missed Win flag and Mistakes for the Player's colour.
 */
export async function analysedWindow(
	db: Db | Tx,
	playerId: string,
	before: Date,
	limit = WINDOW_GAMES,
): Promise<AnalysedWindow> {
	const { games, mistakes } = await analysedGames(db, playerId, before, limit);
	return {
		gameIds: games.map((g) => g.gameId),
		games: games.map(({ gameId, flag }) => ({ gameId, flag })),
		mistakes,
	};
}

/** `analysedWindow` with each Game's end time. */
export async function analysedGames(
	db: Db | Tx,
	playerId: string,
	before: Date,
	limit: number,
): Promise<AnalysedGames> {
	const rows = await db
		.select({
			gameId: playerGame.gameId,
			endTime: game.endTime,
			colour: playerGame.colour,
			peakWin: gameFlag.peakWin,
			missedWin: gameFlag.missedWin,
			result: gameFlag.result,
		})
		.from(playerGame)
		.innerJoin(
			linkedAccount,
			and(
				eq(linkedAccount.playerId, playerGame.playerId),
				eq(linkedAccount.username, playerGame.username),
				eq(linkedAccount.active, true),
			),
		)
		.innerJoin(
			analysis,
			and(
				eq(analysis.gameId, playerGame.gameId),
				eq(analysis.state, "done"),
				isNotNull(analysis.derivedAt),
			),
		)
		.innerJoin(game, eq(game.id, playerGame.gameId))
		.innerJoin(
			gameFlag,
			and(
				eq(gameFlag.gameId, playerGame.gameId),
				eq(gameFlag.colour, playerGame.colour),
			),
		)
		.where(and(eq(playerGame.playerId, playerId), lt(game.endTime, before)))
		.orderBy(desc(game.endTime), desc(game.id))
		.limit(limit);

	const gameIds = rows.map((r) => r.gameId);
	const colourOf = new Map<string, Colour>(
		rows.map((r) => [r.gameId, r.colour]),
	);
	const mistakes =
		gameIds.length === 0
			? []
			: await db
					.select({
						gameId: mistake.gameId,
						colour: mistake.colour,
						loss: mistake.loss,
						area: mistake.area,
					})
					.from(mistake)
					.where(inArray(mistake.gameId, gameIds));

	return {
		games: rows.map((r) => ({
			gameId: r.gameId,
			endTime: r.endTime,
			flag: {
				colour: r.colour,
				peakWin: r.peakWin,
				missedWin: r.missedWin,
				result: r.result,
			},
		})),
		mistakes: mistakes
			.filter((m) => colourOf.get(m.gameId) === m.colour)
			.map(({ gameId, loss, area }) => ({ gameId, loss, area })),
	};
}

/** Each candidate's cost, the Game count and how many Mistakes it holds. */
export async function weaknessView(
	db: Db,
	playerId: string,
): Promise<WeaknessView> {
	const window = await analysedWindow(db, playerId, END_OF_TIME);
	const costs = areaCosts(window);
	const counts = new Map<Candidate, number>();
	for (const m of window.mistakes) {
		counts.set(m.area, (counts.get(m.area) ?? 0) + 1);
	}
	return {
		games: window.games.length,
		thresholds: await thresholds(db),
		areas: CANDIDATES.map((candidate) => ({
			candidate,
			cost: costs[candidate],
			mistakes: counts.get(candidate) ?? 0,
		})),
	};
}

/**
 * The Mistakes behind one area's cost: those in the cost window that count
 * toward `area`, costliest first.
 */
export async function mistakesForArea(
	db: Db,
	playerId: string,
	area: Candidate,
	limit = 50,
): Promise<MistakeView[]> {
	const { gameIds } = await analysedWindow(db, playerId, END_OF_TIME);
	if (gameIds.length === 0) return [];
	const rows = await db
		.select({
			mistake,
			url: game.url,
			endTime: game.endTime,
			pv: positionEval.pv,
		})
		.from(mistake)
		.innerJoin(
			playerGame,
			and(
				eq(playerGame.playerId, playerId),
				eq(playerGame.gameId, mistake.gameId),
				eq(playerGame.colour, mistake.colour),
			),
		)
		.innerJoin(game, eq(game.id, mistake.gameId))
		.leftJoin(
			positionEval,
			and(
				eq(positionEval.gameId, mistake.gameId),
				eq(positionEval.ply, mistake.ply),
			),
		)
		.where(and(inArray(mistake.gameId, gameIds), eq(mistake.area, area)))
		.orderBy(desc(mistake.loss), desc(game.endTime), mistake.ply)
		.limit(limit);

	return rows.map(({ mistake: m, url, endTime, pv }) => ({
		gameId: m.gameId,
		ply: m.ply,
		url,
		endTime: endTime.toISOString(),
		colour: m.colour,
		fen: m.fen,
		played: m.played,
		best: m.best,
		pv: pv ?? [],
		winBefore: m.winBefore,
		winAfter: m.winAfter,
		loss: m.loss,
		phase: m.phase,
		tags: m.tags,
		area: m.area,
		clockLeftCs: m.clockLeftCs,
		spentCs: m.spentCs,
		ready: m.ready,
	}));
}
