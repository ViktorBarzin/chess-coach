/**
 * Test helpers for the chess.com import modules: a migrated throwaway
 * database (TEST_DATABASE_URL) with a pool large enough for concurrent
 * callers, the fake chess.com from scripts/fake-chesscom.ts, and the
 * fixture Games. Only *.test.ts files import this.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { migratedTestDatabase } from "@viktorbarzin/pg/testing";
import { SQL } from "bun";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";

import { app } from "#/app.config";
import * as schema from "#/server/db/schema.server";
import type { Db } from "#/server/db.server";
import type {
	JobDeps,
	JobPayloads,
	QueueName,
} from "#/server/jobs/queues.server";
import {
	type FakeChesscom,
	startFakeChesscom,
} from "../../scripts/fake-chesscom";
import {
	type ChesscomGame,
	DEFAULT_FIXTURES_DIR,
	type FixturePlayer,
} from "../../scripts/make-chesscom-fixtures";

export const testDatabaseUrl = process.env.TEST_DATABASE_URL ?? "";

/** "Now" in the import tests: the fixtures' December runs to the 20th. */
export const NOW = new Date("2026-12-21T12:00:00Z");

export interface ImportEnv {
	db: Db;
	/** The test database's URL, for a listener of its own. */
	url: string;
	/** A second pool on the same database: another process's view. */
	otherDb: Db;
	fake: FakeChesscom;
	/** Empty every table the import touches and reset the fake. */
	clear(): Promise<void>;
	stop(): Promise<void>;
}

export async function startImportEnv(
	prefix: string,
	opts: { delayMs?: number } = {},
): Promise<ImportEnv> {
	const database = await migratedTestDatabase({
		adminUrl: testDatabaseUrl,
		migrationsFolder: resolve(import.meta.dir, "../../drizzle"),
		lockKey: app.migrationLockKey,
		prefix,
	});
	const client = new SQL({ url: database.url, max: 6 });
	const otherClient = new SQL({ url: database.url, max: 3 });
	const db = drizzle({ client, schema }) as unknown as Db;
	const otherDb = drizzle({ client: otherClient, schema }) as unknown as Db;
	const fake = await startFakeChesscom(
		opts.delayMs === undefined ? {} : { delayMs: opts.delayMs },
	);
	process.env.CHESSCOM_BASE_URL = fake.url;
	return {
		db,
		url: database.url,
		otherDb,
		fake,
		async clear() {
			await db.execute(sql`
				truncate player, game, chesscom_archive, engine_job, analysis, import_check cascade
			`);
			await db.execute(sql`
				update import_status set delayed_until = null, backoff_s = 0, last_status = null
			`);
			fake.reset();
		},
		async stop() {
			await fake.stop();
			await client.close();
			await otherClient.close();
			await database.drop();
		},
	};
}

export interface SentJob {
	queue: QueueName;
	data: JobPayloads[QueueName];
	opts?: { singletonKey?: string; startAfter?: Date };
}

/** JobDeps with a settable clock and a `send` that records jobs. */
export function testDeps(
	db: Db,
	start: Date = NOW,
): JobDeps & { sent: SentJob[]; at(date: Date): void } {
	let now = start;
	const sent: SentJob[] = [];
	return {
		db,
		now: () => now,
		sent,
		at(date) {
			now = date;
		},
		send: async (queue, data, opts) => {
			sent.push({ queue, data, ...(opts ? { opts } : {}) });
		},
	};
}

/** A Player with an active Linked Account, as linking leaves it. */
export async function addLinkedPlayer(
	db: Db,
	playerId: string,
	username: string,
	opts: { lastSeenAt?: Date; linkedAt?: Date } = {},
): Promise<void> {
	await db
		.insert(schema.player)
		.values({ id: playerId, lastSeenAt: opts.lastSeenAt ?? NOW })
		.onConflictDoNothing();
	await db.insert(schema.linkedAccount).values({
		playerId,
		username,
		active: true,
		linkedAt: opts.linkedAt ?? NOW,
	});
}

export function fixture(username: string): FixturePlayer {
	return JSON.parse(
		readFileSync(resolve(DEFAULT_FIXTURES_DIR, `${username}.json`), "utf8"),
	) as FixturePlayer;
}

export function fixtureGames(username: string): ChesscomGame[] {
	return Object.values(fixture(username).months).flat();
}

const STANDARD = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/** The fixture Games the Backfill may import: blitz or rapid, standard rules and start. */
export function eligible(games: ChesscomGame[]): ChesscomGame[] {
	return games.filter(
		(g) =>
			(g.time_class === "blitz" || g.time_class === "rapid") &&
			g.rules === "chess" &&
			g.initial_setup === STANDARD,
	);
}

export function newestIds(games: ChesscomGame[], n: number): string[] {
	return [...games]
		.sort((a, b) => b.end_time - a.end_time)
		.slice(0, n)
		.map((g) => g.uuid)
		.sort();
}
