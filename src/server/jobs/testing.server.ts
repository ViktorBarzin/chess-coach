/**
 * Test helpers for the pipeline's database tests: a migrated throwaway
 * database per test file (TEST_DATABASE_URL, as stack.md says) and small
 * seeders for the rows a Game needs. Tests skip when TEST_DATABASE_URL is
 * unset.
 */
import { resolve } from "node:path";
import {
	type MigratedTestDatabase,
	migratedTestDatabase,
} from "@viktorbarzin/pg/testing";
import { drizzle } from "drizzle-orm/bun-sql";

import { app } from "#/app.config";
import type { Colour } from "#/domain/types";
import * as schema from "#/server/db/schema.server";
import type { Db } from "#/server/db.server";

import type { JobDeps, JobPayloads, QueueName } from "./queues.server";

export const testDatabaseUrl = process.env.TEST_DATABASE_URL ?? "";

export interface TestDb {
	db: Db;
	database: MigratedTestDatabase;
}

export async function openTestDb(prefix: string): Promise<TestDb> {
	const database = await migratedTestDatabase({
		adminUrl: testDatabaseUrl,
		migrationsFolder: resolve(import.meta.dir, "../../../drizzle"),
		lockKey: app.migrationLockKey,
		prefix,
	});
	return { database, db: drizzle({ client: database.client, schema }) };
}

export interface SentJob<Q extends QueueName = QueueName> {
	queue: Q;
	data: JobPayloads[Q];
	opts?: { singletonKey?: string; startAfter?: Date };
}

/** JobDeps whose `send` records jobs instead of queueing them. */
export function recordingDeps(
	db: Db,
	now: () => Date = () => new Date(),
): JobDeps & { sent: SentJob[] } {
	const sent: SentJob[] = [];
	return {
		db,
		now,
		sent,
		send: async (queue, data, opts) => {
			sent.push({ queue, data, opts } as SentJob);
		},
	};
}

/** 40 plies of a quiet game, every move legal, ending with no result on the board. */
export const LONG_GAME = [
	"e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6",
	"e1g1 f8e7 f1e1 b7b5 a4b3 d7d6 c2c3 e8g8",
	"h2h3 c6a5 b3c2 c7c5 d2d4 d8c7 b1d2 c5d4",
	"c3d4 a5c6 d2b3 a6a5 c1e3 a5a4 b3d2 c8d7",
	"a1c1 c7b7 d2f1 f8c8 f1g3 b5b4 a2a3 b4a3",
]
	.join(" ")
	.split(" ");

let counter = 0;

/** A Player, optionally with an active Linked Account. */
export async function seedPlayer(
	db: Db,
	opts: { username?: string; engineTurnAt?: Date | null } = {},
): Promise<{ playerId: string; username: string }> {
	counter += 1;
	const playerId = `player-${counter}`;
	const username = opts.username ?? `user${counter}`;
	await db.insert(schema.player).values({ id: playerId });
	await db.insert(schema.linkedAccount).values({
		playerId,
		username,
		active: true,
		engineTurnAt: opts.engineTurnAt ?? null,
	});
	return { playerId, username };
}

/** A Game between `white` and `black`, ended at `endTime`. */
export async function seedGame(
	db: Db,
	opts: {
		id?: string;
		white: string;
		black: string;
		moves?: string[];
		endTime?: Date;
		whiteResult?: string;
		blackResult?: string;
	},
): Promise<string> {
	counter += 1;
	const id = opts.id ?? `game-${counter}`;
	await db.insert(schema.game).values({
		id,
		url: `https://www.chess.com/game/live/${counter}`,
		white: opts.white,
		black: opts.black,
		whiteRating: 1500,
		blackRating: 1500,
		timeClass: "blitz",
		timeControl: "300",
		endTime: opts.endTime ?? new Date("2026-12-01T12:00:00Z"),
		whiteResult: opts.whiteResult ?? "resigned",
		blackResult: opts.blackResult ?? "win",
		moves: opts.moves ?? LONG_GAME,
		clocksCs: null,
		pgn: "",
	});
	return id;
}

export async function linkGame(
	db: Db,
	opts: {
		playerId: string;
		gameId: string;
		username: string;
		colour: Colour;
		source?: "backfill" | "new";
	},
): Promise<void> {
	await db.insert(schema.playerGame).values({
		playerId: opts.playerId,
		gameId: opts.gameId,
		username: opts.username,
		colour: opts.colour,
		source: opts.source ?? "backfill",
	});
}
