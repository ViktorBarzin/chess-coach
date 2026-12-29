import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type ErrorRecord, onErrorRecord } from "@viktorbarzin/log";
import { Chess } from "chess.js";
import { and, asc, eq, inArray } from "drizzle-orm";

import {
	analysis,
	engineJob,
	gameFlag,
	linkedAccount,
	mistake,
	moveEval,
	positionEval,
	repertoireBase,
} from "#/server/db/schema.server";

import { drain, gameEvals } from "../../scripts/fake-engine";
import { runDerive } from "./derive.server";
import { enqueueGameAnalysis } from "./engine-queue.server";
import {
	LONG_GAME,
	linkGame,
	openTestDb,
	recordingDeps,
	seedGame,
	seedPlayer,
	type TestDb,
	testDatabaseUrl,
} from "./jobs/testing.server";

describe.skipIf(!testDatabaseUrl)("derive", () => {
	let t: TestDb;
	beforeEach(async () => {
		t = await openTestDb("cc_derive");
	});
	afterEach(async () => {
		await t?.database.drop();
	});

	const engine = () => drain(t.database.client);
	const derive = () => runDerive(recordingDeps(t.db));

	/** A Player playing White in LONG_GAME, its Game queued at `priority`. */
	async function whiteGame(priority: 0 | 2) {
		const p = await seedPlayer(t.db);
		const gameId = await seedGame(t.db, { white: p.username, black: "opp" });
		await linkGame(t.db, {
			...p,
			gameId,
			colour: "white",
			source: priority === 0 ? "new" : "backfill",
		});
		await enqueueGameAnalysis(t.db, { gameId, playerId: p.playerId, priority });
		return { ...p, gameId };
	}

	async function mistakes(gameId: string) {
		return t.db
			.select()
			.from(mistake)
			.where(eq(mistake.gameId, gameId))
			.orderBy(asc(mistake.ply));
	}

	async function movesJobs(gameId: string) {
		const rows = await t.db
			.select()
			.from(engineJob)
			.where(eq(engineJob.kind, "moves"));
		return rows.filter((r) => r.target.startsWith(`${gameId}:`));
	}

	function legalUci(fen: string): string[] {
		return new Chess(fen)
			.moves({ verbose: true })
			.map((m) => `${m.from}${m.to}${m.promotion ?? ""}`)
			.sort();
	}

	test("001 US4.2 analysis.all-moves-in-mistakes: every legal move of each Mistake position is evaluated", async () => {
		const { gameId } = await whiteGame(2);
		await engine();
		const first = await derive();
		expect(first.games).toBe(1);

		const found = await mistakes(gameId);
		expect(found.length).toBeGreaterThan(0);
		expect((await movesJobs(gameId)).map((j) => j.target).sort()).toEqual(
			found.map((m) => `${gameId}:${m.ply}`).sort(),
		);

		await engine();
		await derive();
		for (const m of await mistakes(gameId)) {
			const evals = await t.db
				.select()
				.from(moveEval)
				.where(and(eq(moveEval.gameId, gameId), eq(moveEval.ply, m.ply)));
			expect(evals.map((e) => e.uci).sort()).toEqual(legalUci(m.fen));
			expect(m.ready).toBe(true);
		}
	});

	test("mistake.feeds-training: a Mistake is ready for training only once its move evals exist", async () => {
		const { gameId } = await whiteGame(2);
		await engine();
		await derive();
		const before = await mistakes(gameId);
		expect(before.length).toBeGreaterThan(0);
		expect(before.every((m) => !m.ready)).toBe(true);
		expect(before.every((m) => m.best !== m.played)).toBe(true);

		// One position's move evals, not all: only that Mistake is ready.
		const [one] = before;
		if (!one) throw new Error("no Mistake");
		const evals = legalUci(one.fen).map((uci) => ({
			gameId,
			ply: one.ply,
			uci,
			cp: 0,
			mate: null,
			nodes: 1,
		}));
		await t.db.insert(moveEval).values(evals.slice(1));
		expect((await derive()).mistakesReady).toBe(0);
		await t.db.insert(moveEval).values(evals.slice(0, 1));
		expect((await derive()).mistakesReady).toBe(1);

		const after = await mistakes(gameId);
		expect(after.filter((m) => m.ready).map((m) => m.ply)).toEqual([one.ply]);
	});

	test("001 US4.1 mistake.only-own-moves: only the sides some Player links get Mistakes", async () => {
		const white = await seedPlayer(t.db);
		const gameId = await seedGame(t.db, {
			white: white.username,
			black: "opp",
		});
		await linkGame(t.db, { ...white, gameId, colour: "white" });
		// White blunders at ply 10, Black at ply 21.
		const cp = (ply: number) => (ply <= 10 ? 0 : ply <= 21 ? -300 : 0);
		const rows = gameEvals(LONG_GAME, "white").map((r) => ({
			...r,
			cp: cp(r.ply),
			gameId,
		}));
		await t.db.insert(positionEval).values(rows);
		await t.db.insert(analysis).values({ gameId, state: "done" });
		await t.db.insert(engineJob).values({
			kind: "game",
			target: gameId,
			playerId: white.playerId,
			priority: 2,
			status: "done",
		});

		await derive();
		expect((await mistakes(gameId)).map((m) => [m.ply, m.colour])).toEqual([
			[10, "white"],
		]);
		const flags = await t.db
			.select()
			.from(gameFlag)
			.where(eq(gameFlag.gameId, gameId));
		expect(flags.map((f) => f.colour)).toEqual(["white"]);

		// A second Player links the other side of the same Game.
		const black = await seedPlayer(t.db, { username: "opp" });
		await linkGame(t.db, { ...black, gameId, colour: "black" });
		await enqueueGameAnalysis(t.db, {
			gameId,
			playerId: black.playerId,
			priority: 2,
		});
		await derive();
		expect((await mistakes(gameId)).map((m) => [m.ply, m.colour])).toEqual([
			[10, "white"],
			[21, "black"],
		]);
	});

	test("001 US3.3 queue.survives-restart: deriving twice changes nothing", async () => {
		const { gameId } = await whiteGame(2);
		await engine();
		await derive();
		const snapshot = async () => ({
			mistakes: await mistakes(gameId),
			jobs: await movesJobs(gameId),
			flags: await t.db.select().from(gameFlag),
		});
		const once = await snapshot();
		expect(await derive()).toEqual({ games: 0, mistakesReady: 0, failed: 0 });
		expect(await snapshot()).toEqual(once);

		await engine();
		await derive();
		const done = await snapshot();
		expect(await derive()).toEqual({ games: 0, mistakesReady: 0, failed: 0 });
		expect(await snapshot()).toEqual(done);
	});

	test("queue.gives-up: a failed Analysis is reported to the operator once", async () => {
		const { gameId } = await whiteGame(2);
		await t.db
			.update(analysis)
			.set({ state: "failed" })
			.where(eq(analysis.gameId, gameId));
		const records: ErrorRecord[] = [];
		const off = onErrorRecord((r) => records.push(r));
		try {
			expect((await derive()).failed).toBe(1);
			expect((await derive()).failed).toBe(0);
		} finally {
			off();
		}
		expect(records).toHaveLength(1);
		expect(records[0]?.message).toContain("failed");
		expect(await mistakes(gameId)).toHaveLength(0);
	});

	test("001 US3.1 queue.new-games-first: a new Game's moves jobs outrank a Backfill Game's", async () => {
		const fresh = await whiteGame(0);
		const backfill = await whiteGame(2);
		await engine();
		await derive();
		const freshJobs = await movesJobs(fresh.gameId);
		const backfillJobs = await movesJobs(backfill.gameId);
		expect(freshJobs.length).toBeGreaterThan(0);
		expect(backfillJobs.length).toBeGreaterThan(0);
		expect(new Set(freshJobs.map((j) => j.priority))).toEqual(new Set([1]));
		expect(new Set(backfillJobs.map((j) => j.priority))).toEqual(new Set([3]));
	});

	test("progress.area-history: a Backfill whose Games are all analysed is done, fills past weeks and builds the Repertoire", async () => {
		const p = await whiteGame(2);
		await t.db
			.update(linkedAccount)
			.set({ backfillTotal: 1 })
			.where(eq(linkedAccount.playerId, p.playerId));
		const deps = recordingDeps(t.db);
		await runDerive(deps);
		expect(deps.sent).toHaveLength(0);

		await engine();
		await runDerive(deps);
		await runDerive(deps);
		const [account] = await t.db
			.select()
			.from(linkedAccount)
			.where(eq(linkedAccount.playerId, p.playerId));
		expect(account?.backfillState).toBe("done");
		// pg-boss keeps one job per singleton key, so repeated sends are one job.
		const sent: unknown[] = [
			...new Map(
				deps.sent.map((s) => [
					`${s.queue}|${JSON.stringify(s.data)}`,
					[s.queue, s.data],
				]),
			).values(),
		];
		// The second run finds no Repertoire yet (no build ran here), so it
		// queues the sweep's build, which builds nothing once the first
		// build has written the trees.
		expect(sent).toEqual([
			["focus-weekly", { playerId: p.playerId, backfillDone: true }],
			["repertoire-build", { playerId: p.playerId, reason: "backfill" }],
			["repertoire-build", { playerId: p.playerId, reason: "sweep" }],
		]);
	});

	test("003 repertoire.built-after-backfill: a Backfill done before the Repertoire existed still gets its first build", async () => {
		const done = await seedPlayer(t.db);
		const built = await seedPlayer(t.db);
		const running = await seedPlayer(t.db);
		await t.db
			.update(linkedAccount)
			.set({ backfillState: "done" })
			.where(inArray(linkedAccount.playerId, [done.playerId, built.playerId]));
		await t.db
			.update(linkedAccount)
			.set({ backfillState: "running" })
			.where(eq(linkedAccount.playerId, running.playerId));
		await t.db.insert(repertoireBase).values({
			playerId: built.playerId,
			colour: "white",
			tree: { nodes: {} } as never,
			builtAt: new Date(),
			inputsHash: "h",
		});
		const deps = recordingDeps(t.db);
		await runDerive(deps);
		const sent: unknown[] = deps.sent.map((s) => [s.queue, s.data]);
		expect(sent).toEqual([
			["repertoire-build", { playerId: done.playerId, reason: "sweep" }],
		]);
	});

	test("backfill.progress-visible: derive tells every Player who links the Game to refresh", async () => {
		const { gameId, playerId } = await whiteGame(2);
		await engine();
		const sql = t.database.client;
		const heard: string[] = [];
		const sub = await sql.listen("chess_coach_events", (p) => heard.push(p));
		try {
			await derive();
			await Bun.sleep(100);
		} finally {
			await sub.unlisten();
		}
		const messages = heard.map((h) => JSON.parse(h));
		expect(messages).toContainEqual({
			to: playerId,
			event: {
				type: "invalidate",
				keys: [
					["backfill"],
					["weakness"],
					["mistakes"],
					["progress"],
					["training"],
					// Every invalidate also tells devices to pull (spec 004 mirror.automatic).
					["sync"],
				],
				source: null,
			},
		});
		expect(gameId).toBeTruthy();
	});
});
