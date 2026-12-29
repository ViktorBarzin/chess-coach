import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import { analysis, engineJob, repertoireEval } from "#/server/db/schema.server";

import {
	enqueueGameAnalysis,
	enqueueMovesAnalysis,
	enqueuePositionEval,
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

	const AFTER_E4_C5 =
		"rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -";
	const AFTER_D4 = "rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq -";

	test("003 US1.5 repertoire.reply-answer: a position no Game reached is queued once for the engine at priority 4", async () => {
		const { playerId } = await seedPlayer(t.db);
		const other = await seedPlayer(t.db);

		await enqueuePositionEval(t.db, AFTER_E4_C5, playerId);
		await enqueuePositionEval(t.db, AFTER_E4_C5, other.playerId);

		const rows = await jobs(AFTER_E4_C5);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			kind: "position",
			target: AFTER_E4_C5,
			priority: 4,
			status: "queued",
			playerId,
		});
	});

	test("003 US1.5 repertoire.reply-answer: a position the engine already evaluated, or whose job ran, is not queued", async () => {
		const { playerId } = await seedPlayer(t.db);
		await t.db
			.insert(repertoireEval)
			.values({ positionKey: AFTER_D4, cp: 20, best: "d7d5", nodes: 1000 });
		await enqueuePositionEval(t.db, AFTER_D4, playerId);
		expect(await jobs(AFTER_D4)).toHaveLength(0);

		const failed = "rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R b KQkq -";
		await enqueuePositionEval(t.db, failed, playerId);
		await t.db
			.update(engineJob)
			.set({ status: "failed" })
			.where(eq(engineJob.target, failed));
		await enqueuePositionEval(t.db, failed, playerId);
		expect(await jobs(failed)).toHaveLength(1);
	});
});
