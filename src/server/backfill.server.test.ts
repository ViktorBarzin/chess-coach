import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	setDefaultTimeout,
	test,
} from "bun:test";
import { eq, inArray } from "drizzle-orm";

import { backfillProgress, FALLBACK_SECONDS_PER_GAME } from "./backfill.server";
import {
	addLinkedPlayer,
	type ImportEnv,
	NOW,
	startImportEnv,
	testDatabaseUrl,
	testDeps,
} from "./chesscom.server.testing";
import {
	analysis,
	importStatus,
	linkedAccount,
	player,
	playerGame,
} from "./db/schema.server";
import { runChesscomJob } from "./import.server";

setDefaultTimeout(30_000);

describe.skipIf(!testDatabaseUrl)("Backfill progress", () => {
	let env: ImportEnv;
	beforeAll(async () => {
		env = await startImportEnv("cc_backfill");
	}, 60_000);
	afterAll(async () => {
		await env?.stop();
	});
	beforeEach(async () => {
		await env.clear();
	});

	test("backfill.progress-visible: imported, Analysed and failed out of the total, with the time left", async () => {
		await env.db.insert(player).values({ id: "nobody" });
		expect(await backfillProgress(env.db, "nobody", NOW)).toEqual({
			state: "none",
			total: null,
			imported: 0,
			analysed: 0,
			failed: 0,
			etaSeconds: null,
			delayedUntil: null,
			noGames: false,
		});

		await addLinkedPlayer(env.db, "p1", "smallplayer");
		await runChesscomJob(testDeps(env.db), {
			kind: "check",
			username: "smallplayer",
		});

		// No Analysis finished yet: the fallback pace.
		expect(await backfillProgress(env.db, "p1", NOW)).toEqual({
			state: "running",
			total: 40,
			imported: 40,
			analysed: 0,
			failed: 0,
			etaSeconds: Math.round(40 * FALLBACK_SECONDS_PER_GAME),
			delayedUntil: null,
			noGames: false,
		});

		// 10 done, 30 s apart, and 2 failed: 28 left at 30 s each.
		const ids = (
			await env.db
				.select({ gameId: playerGame.gameId })
				.from(playerGame)
				.where(eq(playerGame.playerId, "p1"))
		).map((r) => r.gameId);
		for (const [i, id] of ids.slice(0, 10).entries())
			await env.db
				.update(analysis)
				.set({
					state: "done",
					finishedAt: new Date(NOW.getTime() + i * 30_000),
				})
				.where(eq(analysis.gameId, id));
		await env.db
			.update(analysis)
			.set({ state: "failed" })
			.where(inArray(analysis.gameId, ids.slice(10, 12)));
		await env.db
			.update(importStatus)
			.set({ delayedUntil: new Date(NOW.getTime() + 60_000), backoffS: 60 });

		expect(await backfillProgress(env.db, "p1", NOW)).toEqual({
			state: "running",
			total: 40,
			imported: 40,
			analysed: 10,
			failed: 2,
			etaSeconds: 28 * 30,
			delayedUntil: new Date(NOW.getTime() + 60_000).toISOString(),
			noGames: false,
		});
		// A delay that has run out is not shown.
		const later = new Date(NOW.getTime() + 120_000);
		expect(
			(await backfillProgress(env.db, "p1", later)).delayedUntil,
		).toBeNull();
	});

	test("backfill.progress-visible: an idle engine does not slow the estimate, and backfilling Players share the engine", async () => {
		await addLinkedPlayer(env.db, "p1", "smallplayer");
		await runChesscomJob(testDeps(env.db), {
			kind: "check",
			username: "smallplayer",
		});
		const ids = (
			await env.db
				.select({ gameId: playerGame.gameId })
				.from(playerGame)
				.where(eq(playerGame.playerId, "p1"))
		).map((r) => r.gameId);
		// 19 Analyses 30 s apart that finished 10 hours ago, and 1 just now.
		const overnight = NOW.getTime() - 10 * 3600_000;
		for (const [i, id] of ids.slice(0, 19).entries())
			await env.db
				.update(analysis)
				.set({ state: "done", finishedAt: new Date(overnight + i * 30_000) })
				.where(eq(analysis.gameId, id));
		await env.db
			.update(analysis)
			.set({ state: "done", finishedAt: NOW })
			.where(eq(analysis.gameId, ids[19] ?? ""));

		// Fewer than 2 Analyses in the window: the fallback pace, not 10 h / 19.
		expect((await backfillProgress(env.db, "p1", NOW)).etaSeconds).toBe(
			Math.round(20 * FALLBACK_SECONDS_PER_GAME),
		);

		// A second recent Analysis 30 s earlier: the measured pace.
		await env.db
			.update(analysis)
			.set({ finishedAt: new Date(NOW.getTime() - 30_000) })
			.where(eq(analysis.gameId, ids[18] ?? ""));
		expect((await backfillProgress(env.db, "p1", NOW)).etaSeconds).toBe(
			20 * 30,
		);

		// Two more Players backfilling: each gets a third of the engine.
		await addLinkedPlayer(env.db, "p2", "other2");
		await addLinkedPlayer(env.db, "p3", "other3");
		// A Player whose Backfill is done does not share it.
		await addLinkedPlayer(env.db, "p4", "other4");
		await env.db
			.update(linkedAccount)
			.set({ backfillState: "done" })
			.where(eq(linkedAccount.playerId, "p4"));
		expect((await backfillProgress(env.db, "p1", NOW)).etaSeconds).toBe(
			3 * 20 * 30,
		);
	});
});
