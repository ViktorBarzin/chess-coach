/**
 * Test helpers for the Player modules: a fresh migrated database per test
 * (TEST_DATABASE_URL) and builders for the rows those modules read. Only
 * *.test.ts files import this.
 */
import { resolve } from "node:path";
import { migratedTestDatabase } from "@viktorbarzin/pg/testing";
import { drizzle } from "drizzle-orm/bun-sql";

import { app } from "#/app.config";
import type {
	Candidate,
	Colour,
	Outcome,
	Phase,
	Tag,
	TimeClass,
} from "#/domain/types";
import * as schema from "#/server/db/schema.server";
import type { Db } from "#/server/db.server";
import type { QueueName, Send } from "#/server/jobs/queues.server";

export const adminUrl = process.env.TEST_DATABASE_URL;

export interface TestDb {
	db: Db;
	drop(): Promise<void>;
}

export async function freshDb(prefix: string): Promise<TestDb> {
	const database = await migratedTestDatabase({
		adminUrl: adminUrl as string,
		migrationsFolder: resolve(import.meta.dir, "../../drizzle"),
		lockKey: app.migrationLockKey,
		prefix,
	});
	const db = drizzle({ client: database.client, schema }) as unknown as Db;
	return { db, drop: () => database.drop() };
}

/** A Send that records what it was asked to queue. */
export function recordingSend(): {
	send: Send;
	sent: { queue: QueueName; data: unknown }[];
} {
	const sent: { queue: QueueName; data: unknown }[] = [];
	const send: Send = async (queue, data) => {
		sent.push({ queue, data });
	};
	return { send, sent };
}

export async function addPlayer(
	db: Db,
	id: string,
	username: string | null,
	opts: { setAside?: string[] } = {},
): Promise<void> {
	await db.insert(schema.player).values({ id }).onConflictDoNothing();
	for (const old of opts.setAside ?? []) {
		await db.insert(schema.linkedAccount).values({
			playerId: id,
			username: old,
			active: false,
			setAsideAt: new Date("2026-01-01T00:00:00Z"),
			backfillState: "done",
		});
	}
	if (username !== null) {
		await db.insert(schema.linkedAccount).values({
			playerId: id,
			username,
			active: true,
			backfillState: "done",
		});
	}
}

export interface GameSpec {
	id: string;
	white: string;
	black: string;
	endTime: Date;
	timeClass?: TimeClass;
	whiteRating?: number;
	blackRating?: number;
	/** Analysis state; "derived" is done with derived_at set. */
	analysis?: "derived" | "done" | "queued" | null;
	/** The search budget of a done Analysis; default "fast", as for a Backfill Game. */
	budget?: "deep" | "fast";
}

export async function addGame(db: Db, g: GameSpec): Promise<void> {
	await db.insert(schema.game).values({
		id: g.id,
		url: `https://www.chess.com/game/live/${g.id}`,
		white: g.white,
		black: g.black,
		whiteRating: g.whiteRating ?? 1500,
		blackRating: g.blackRating ?? 1500,
		timeClass: g.timeClass ?? "blitz",
		timeControl: g.timeClass === "rapid" ? "600" : "180",
		endTime: g.endTime,
		whiteResult: "win",
		blackResult: "checkmated",
		moves: ["e2e4", "e7e5"],
		clocksCs: null,
		pgn: "1. e4 e5",
	});
	const state = g.analysis === undefined ? "derived" : g.analysis;
	if (state !== null) {
		await db.insert(schema.analysis).values({
			gameId: g.id,
			state: state === "derived" ? "done" : state,
			finishedAt: state === "queued" ? null : g.endTime,
			derivedAt: state === "derived" ? g.endTime : null,
			budget: state === "queued" ? null : (g.budget ?? "fast"),
		});
	}
}

export async function linkGame(
	db: Db,
	playerId: string,
	gameId: string,
	username: string,
	colour: Colour,
): Promise<void> {
	await db
		.insert(schema.playerGame)
		.values({ playerId, gameId, username, colour, source: "backfill" });
}

export async function addFlag(
	db: Db,
	gameId: string,
	colour: Colour,
	flag: { peakWin?: number; missedWin?: boolean; result?: Outcome } = {},
): Promise<void> {
	await db.insert(schema.gameFlag).values({
		gameId,
		colour,
		peakWin: flag.peakWin ?? 50,
		missedWin: flag.missedWin ?? false,
		result: flag.result ?? "win",
	});
}

export async function addMistake(
	db: Db,
	m: {
		gameId: string;
		ply: number;
		colour: Colour;
		loss: number;
		area: Candidate;
		phase?: Phase;
		tags?: Tag[];
	},
): Promise<void> {
	await db.insert(schema.positionEval).values({
		gameId: m.gameId,
		ply: m.ply,
		cp: 0,
		mate: null,
		best: "g1f3",
		pv: ["g1f3", "b8c6", "f1b5"],
	});
	await db.insert(schema.mistake).values({
		gameId: m.gameId,
		ply: m.ply,
		colour: m.colour,
		fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
		played: "a2a3",
		best: "g1f3",
		winBefore: 50,
		winAfter: 50 - m.loss,
		loss: m.loss,
		phase: m.phase ?? "middlegame",
		tags: m.tags ?? [],
		area: m.area,
		clockLeftCs: null,
		spentCs: null,
		ready: true,
	});
}

/**
 * One analysed Game of `username` (playing `colour`) linked to `playerId`,
 * with its flag and the given Mistakes of that colour.
 */
export async function addAnalysedGame(
	db: Db,
	playerId: string,
	username: string,
	g: {
		id: string;
		endTime: Date;
		colour?: Colour;
		opponent?: string;
		mistakes?: { loss: number; area: Candidate }[];
		flag?: { peakWin?: number; missedWin?: boolean; result?: Outcome };
		timeClass?: TimeClass;
		rating?: number;
		analysis?: GameSpec["analysis"];
	},
): Promise<void> {
	const colour = g.colour ?? "white";
	const opponent = g.opponent ?? "opponent";
	await addGame(db, {
		id: g.id,
		white: colour === "white" ? username : opponent,
		black: colour === "white" ? opponent : username,
		endTime: g.endTime,
		...(g.timeClass ? { timeClass: g.timeClass } : {}),
		...(g.rating !== undefined
			? colour === "white"
				? { whiteRating: g.rating, blackRating: 1000 }
				: { blackRating: g.rating, whiteRating: 1000 }
			: {}),
		...(g.analysis !== undefined ? { analysis: g.analysis } : {}),
	});
	await linkGame(db, playerId, g.id, username, colour);
	if (g.analysis === undefined || g.analysis === "derived") {
		await addFlag(db, g.id, colour, g.flag);
		let ply = colour === "white" ? 10 : 11;
		for (const m of g.mistakes ?? []) {
			await addMistake(db, { gameId: g.id, ply, colour, ...m });
			ply += 2;
		}
	}
}
