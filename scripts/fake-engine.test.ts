/**
 * The fake engine writes the analysis columns the worker writes, so e2e runs
 * see a Game's budget (005 report.quick-note) and progress as production does.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import { analysis } from "#/server/db/schema.server";
import { enqueueGameAnalysis } from "#/server/engine-queue.server";
import {
	LONG_GAME,
	linkGame,
	openTestDb,
	seedGame,
	seedPlayer,
	type TestDb,
	testDatabaseUrl,
} from "#/server/jobs/testing.server";

import { drain } from "./fake-engine";

describe.skipIf(!testDatabaseUrl)("fake engine", () => {
	let t: TestDb;
	beforeEach(async () => {
		t = await openTestDb("cc_fake_engine");
	});
	afterEach(async () => {
		await t?.database.drop();
	});

	async function queued(priority: 0 | 2) {
		const p = await seedPlayer(t.db);
		const gameId = await seedGame(t.db, { white: p.username, black: "opp" });
		await linkGame(t.db, {
			...p,
			gameId,
			colour: "white",
			source: priority === 0 ? "new" : "backfill",
		});
		await enqueueGameAnalysis(t.db, { gameId, playerId: p.playerId, priority });
		return gameId;
	}

	test("005 US3.5 report.quick-note: a new Game is labelled deep and a Backfill Game fast, with every position counted", async () => {
		const fresh = await queued(0);
		const backfill = await queued(2);

		await drain(t.database.client);

		const row = async (gameId: string) => {
			const [a] = await t.db
				.select()
				.from(analysis)
				.where(eq(analysis.gameId, gameId));
			return a;
		};
		const plies = LONG_GAME.length + 1;
		for (const [gameId, budget] of [
			[fresh, "deep"],
			[backfill, "fast"],
		] as const) {
			const a = await row(gameId);
			expect(a?.state).toBe("done");
			expect(a?.budget).toBe(budget);
			expect(a?.pliesDone).toBe(plies);
			expect(a?.startedAt).toBeInstanceOf(Date);
		}
	});
});
