import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import { analysis, engineJob } from "#/server/db/schema.server";

import {
	enqueueGameAnalysis,
	enqueueMovesAnalysis,
} from "./engine-queue.server";
import {
	openTestDb,
	seedGame,
	seedPlayer,
	type TestDb,
	testDatabaseUrl,
} from "./jobs/testing.server";

describe.skipIf(!testDatabaseUrl)("engine queue, enqueue side", () => {
	let t: TestDb;
	beforeAll(async () => {
		t = await openTestDb("cc_enqueue");
	});
	afterAll(async () => {
		await t?.database.drop();
	});

	async function jobs(target: string) {
		return t.db.select().from(engineJob).where(eq(engineJob.target, target));
	}

	test("001 US3.2 queue.round-robin: a Game queued twice is one job at the lower priority", async () => {
		const { playerId, username } = await seedPlayer(t.db);
		const gameId = await seedGame(t.db, { white: username, black: "x" });

		await enqueueGameAnalysis(t.db, { gameId, playerId, priority: 2 });
		await enqueueGameAnalysis(t.db, { gameId, playerId, priority: 0 });
		await enqueueGameAnalysis(t.db, { gameId, playerId, priority: 2 });

		const rows = await jobs(gameId);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			kind: "game",
			status: "queued",
			priority: 0,
			playerId,
		});
		const [state] = await t.db
			.select()
			.from(analysis)
			.where(eq(analysis.gameId, gameId));
		expect(state?.state).toBe("queued");
	});

	test("001 US3.3 queue.survives-restart: a Game already analysed or running is not queued again", async () => {
		const { playerId, username } = await seedPlayer(t.db);
		for (const state of ["running", "done", "failed"] as const) {
			const gameId = await seedGame(t.db, { white: username, black: "x" });
			await t.db.insert(analysis).values({ gameId, state });
			await enqueueGameAnalysis(t.db, { gameId, playerId, priority: 0 });
			expect(await jobs(gameId)).toHaveLength(0);
			const [row] = await t.db
				.select()
				.from(analysis)
				.where(eq(analysis.gameId, gameId));
			expect(row?.state).toBe(state);
		}
	});

	test("mistake.only-own-moves: queueing an analysed Game again lets derive cover a newly linked side", async () => {
		const { playerId, username } = await seedPlayer(t.db);
		const gameId = await seedGame(t.db, { white: username, black: "x" });
		await t.db
			.insert(analysis)
			.values({ gameId, state: "done", derivedAt: new Date() });
		await enqueueGameAnalysis(t.db, { gameId, playerId, priority: 2 });
		const [row] = await t.db
			.select()
			.from(analysis)
			.where(eq(analysis.gameId, gameId));
		expect(row?.derivedAt).toBeNull();
		expect(await jobs(gameId)).toHaveLength(0);
	});

	test("queue.round-robin: enqueue works inside the caller's transaction", async () => {
		const { playerId, username } = await seedPlayer(t.db);
		const gameId = await seedGame(t.db, { white: username, black: "x" });
		await t.db
			.transaction(async (tx) => {
				await enqueueGameAnalysis(tx, { gameId, playerId, priority: 2 });
				throw new Error("roll back");
			})
			.catch(() => {});
		expect(await jobs(gameId)).toHaveLength(0);
	});

	test("001 US3.1 queue.new-games-first: a moves job queued twice is one job at the lower priority", async () => {
		const { playerId, username } = await seedPlayer(t.db);
		const gameId = await seedGame(t.db, { white: username, black: "x" });

		await enqueueMovesAnalysis(t.db, { gameId, ply: 7, playerId, priority: 3 });
		await enqueueMovesAnalysis(t.db, { gameId, ply: 7, playerId, priority: 1 });
		await enqueueMovesAnalysis(t.db, { gameId, ply: 7, playerId, priority: 3 });

		const rows = await jobs(`${gameId}:7`);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ kind: "moves", priority: 1 });
	});

	test("analysis.all-moves-in-mistakes: a moves job that ran or failed is not queued again", async () => {
		const { playerId, username } = await seedPlayer(t.db);
		const gameId = await seedGame(t.db, { white: username, black: "x" });
		await enqueueMovesAnalysis(t.db, { gameId, ply: 3, playerId, priority: 3 });
		await t.db
			.update(engineJob)
			.set({ status: "running" })
			.where(eq(engineJob.target, `${gameId}:3`));
		await enqueueMovesAnalysis(t.db, { gameId, ply: 3, playerId, priority: 1 });
		const rows = await jobs(`${gameId}:3`);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ status: "running", priority: 3 });
	});
});
