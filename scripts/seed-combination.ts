/**
 * A Player whose only Drills are copies of the Combination fixture
 * (scripts/combination-fixture.ts), for the spec 002 Combination and Review
 * e2e runs and spec 004 `mirror.combination`: `copies` Games, each with one
 * ready Mistake at the fixture position, its move scores, its Combination
 * checks of length 3 with both later steps, and its Mistake Drill, new and
 * due today. Fakes only: no engine, chess.com or lichess.
 */
import { Chess } from "chess.js";

import type { MoveScore } from "#/domain/training-types";
import type { Candidate, Tag } from "#/domain/types";
import { winChance } from "#/domain/win-chance";
import * as schema from "#/server/db/schema.server";
import type { Db } from "#/server/db.server";
import { addMistakeDrills } from "#/server/drills.server";

import { COMBO_FIXTURE } from "./combination-fixture";
import { pickFocus } from "./seed-offline";

export interface SeedCombinationOptions {
	/** The Player id, the OIDC `sub`. */
	playerId: string;
	/** The chess.com username the Games are of, lowercase. */
	username: string;
	/** Games, each one Mistake Drill of the fixture. */
	copies: number;
	/** The current week's picked Focus, and the Mistakes' Weakness Area; null for none. */
	focus: Candidate | null;
}

/** The tag a Mistake of `area` carries (`weakness.*`). */
const TAGS: Partial<Record<Candidate, Tag[]>> = {
	rushed: ["rushed"],
	time_trouble: ["time_trouble"],
	missed_wins: ["missed_win"],
};

/** The position of each later step, after its reply, with the Player to move. */
export function comboStepFens(): string[] {
	const chess = new Chess(COMBO_FIXTURE.fen);
	const play = (uci: string) =>
		chess.move({
			from: uci.slice(0, 2),
			to: uci.slice(2, 4),
			promotion: uci.length > 4 ? uci.slice(4) : undefined,
		});
	play(COMBO_FIXTURE.first);
	return COMBO_FIXTURE.steps.map((s) => {
		play(s.reply);
		const fen = chess.fen();
		play(s.lineMove);
		return fen;
	});
}

const NODES = 200_000;
const MOVE_NODES = 100_000;
const ENGINE_VERSION = "seed";

export async function seedCombinationPlayer(
	db: Db,
	o: SeedCombinationOptions,
): Promise<{ drillIds: string[] }> {
	const f = COMBO_FIXTURE;
	const opp = f.colour === "white" ? "black" : "white";
	const now = new Date();
	await db
		.insert(schema.player)
		.values({ id: o.playerId })
		.onConflictDoNothing();
	await db
		.insert(schema.linkedAccount)
		.values({
			playerId: o.playerId,
			username: o.username,
			active: true,
			backfillTotal: o.copies,
			backfillState: "done",
			lastCheckAt: now,
		})
		.onConflictDoNothing();

	const score = (uci: string): MoveScore => {
		const m = f.moveEvals.find((e) => e.uci === uci);
		if (!m) throw new Error(`COMBO_FIXTURE has no score for ${uci}`);
		return m;
	};
	const winBefore = winChance(score(f.first), f.colour, opp);
	const winAfter = winChance(score(f.played), f.colour, opp);
	const area: Candidate = o.focus ?? "middlegame";
	const pv = [
		f.first,
		...f.steps.flatMap((s) => [s.reply, s.lineMove]),
		...f.tailPv,
	];

	const fens = comboStepFens();
	const drillIds: string[] = [];
	for (let i = 0; i < o.copies; i++) {
		const gameId = `${o.playerId.slice(0, 12)}-combo-${i + 1}`;
		// The newest copy first, one an hour apart, so the Session order is the seed order.
		const endTime = new Date(now.getTime() - (i + 1) * 3600_000);
		const ply = f.colour === "white" ? 0 : 1;
		// One transaction per copy: a ready Mistake with no Combination yet
		// would be queued by derive's backlog, and the fake engine cannot
		// replay this Game's moves to the fixture position.
		await db.transaction(async (tx) => {
			await tx
				.insert(schema.game)
				.values({
					id: gameId,
					url: `https://www.chess.com/game/live/${gameId}`,
					white: f.colour === "white" ? o.username : "rival0",
					black: f.colour === "black" ? o.username : "rival0",
					whiteRating: 1500,
					blackRating: 1500,
					timeClass: "blitz",
					timeControl: "180",
					endTime,
					whiteResult: f.colour === "white" ? "resigned" : "win",
					blackResult: f.colour === "black" ? "resigned" : "win",
					// The Mistake row holds the position; the Game holds only the move played.
					moves: [f.played],
					clocksCs: null,
					pgn: "",
				})
				.onConflictDoNothing();
			await tx
				.insert(schema.analysis)
				.values({
					gameId,
					state: "done",
					nodes: NODES,
					engineVersion: ENGINE_VERSION,
					finishedAt: endTime,
					derivedAt: endTime,
					// Backfill Games are searched at the fast budget (005 `report.quick-note`).
					budget: "fast",
				})
				.onConflictDoNothing();
			await tx
				.insert(schema.playerGame)
				.values({
					playerId: o.playerId,
					gameId,
					username: o.username,
					colour: f.colour,
					source: "backfill",
				})
				.onConflictDoNothing();
			await tx
				.insert(schema.positionEval)
				.values({ gameId, ply, ...score(f.first), best: f.first, pv })
				.onConflictDoNothing();
			await tx
				.insert(schema.moveEval)
				.values(
					f.moveEvals.map((e) => ({ gameId, ply, ...e, nodes: MOVE_NODES })),
				)
				.onConflictDoNothing();
			await tx
				.insert(schema.gameFlag)
				.values([
					{
						gameId,
						colour: f.colour,
						peakWin: winBefore,
						missedWin: area === "missed_wins",
						result: "loss",
					},
					{
						gameId,
						colour: opp,
						peakWin: 55,
						missedWin: false,
						result: "win",
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(schema.mistake)
				.values({
					gameId,
					ply,
					colour: f.colour,
					fen: f.fen,
					played: f.played,
					best: f.first,
					winBefore,
					winAfter,
					loss: winBefore - winAfter,
					phase: area === "opening" || area === "endgame" ? area : "middlegame",
					tags: TAGS[area] ?? [],
					area,
					clockLeftCs: area === "time_trouble" ? 1_000 : 15_000,
					spentCs: area === "rushed" ? 100 : 900,
					ready: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(schema.combination)
				.values({
					gameId,
					ply,
					length: 3,
					tailPv: f.tailPv,
					nodes: NODES,
					engineVersion: ENGINE_VERSION,
				})
				.onConflictDoNothing();
			await tx
				.insert(schema.combinationStep)
				.values(
					f.steps.map((s, k) => ({
						gameId,
						ply,
						step: k + 2,
						reply: s.reply,
						fen: fens[k] as string,
						lineMove: s.lineMove,
					})),
				)
				.onConflictDoNothing();
			await tx
				.insert(schema.combinationMoveEval)
				.values(
					f.stepEvals.flatMap((evals, k) =>
						evals.map((e) => ({
							gameId,
							ply,
							step: k + 2,
							...e,
							nodes: MOVE_NODES,
						})),
					),
				)
				.onConflictDoNothing();
			await addMistakeDrills(tx, gameId, now);
		});
		drillIds.push(`m:${gameId}:${ply}`);
	}
	if (o.focus) await pickFocus(db, o.playerId, o.focus, now);
	return { drillIds };
}
