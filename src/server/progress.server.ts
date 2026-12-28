/**
 * Progress (`progress.*`): the Player's chess.com rating after each Game of
 * their active Linked Account, each candidate's cost per week from
 * `weakness_week`, and their target ratings.
 */
import { and, asc, eq, sql } from "drizzle-orm";

import type { AreaCosts, TimeClass } from "#/domain/types";
import type { ProgressView } from "#/lib/views";
import {
	game,
	linkedAccount,
	playerGame,
	weaknessWeek,
} from "#/server/db/schema.server";
import type { Db } from "#/server/db.server";
import { currentSettings } from "#/server/log.server";

const TIME_CLASSES: readonly TimeClass[] = ["blitz", "rapid"];

export async function progressView(
	db: Db,
	playerId: string,
): Promise<ProgressView> {
	const games = await db
		.select({
			gameId: game.id,
			endTime: game.endTime,
			timeClass: game.timeClass,
			rating: sql<number>`case when ${playerGame.colour} = 'white' then ${game.whiteRating} else ${game.blackRating} end`,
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
		.innerJoin(game, eq(game.id, playerGame.gameId))
		.where(eq(playerGame.playerId, playerId))
		.orderBy(asc(game.endTime), asc(game.id));

	const weeks = await db
		.select()
		.from(weaknessWeek)
		.where(eq(weaknessWeek.playerId, playerId))
		.orderBy(asc(weaknessWeek.weekStart));
	const areaWeeks: ProgressView["areaWeeks"] = [];
	for (const row of weeks) {
		let week = areaWeeks.at(-1);
		if (week?.weekStart !== row.weekStart) {
			week = {
				weekStart: row.weekStart,
				games: row.games,
				costs: {} as AreaCosts,
			};
			areaWeeks.push(week);
		}
		week.costs[row.candidate] = row.cost;
	}

	const { targetRating } = await currentSettings(db, playerId);
	return {
		ratings: TIME_CLASSES.map((timeClass) => ({
			timeClass,
			points: games
				.filter((g) => g.timeClass === timeClass)
				.map((g) => ({
					at: g.endTime.toISOString(),
					rating: g.rating,
					gameId: g.gameId,
				})),
		})),
		areaWeeks,
		targets: targetRating,
	};
}
