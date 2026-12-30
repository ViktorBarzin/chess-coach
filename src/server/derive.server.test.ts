import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type ErrorRecord, onErrorRecord } from "@viktorbarzin/log";
import { Chess } from "chess.js";
import { and, asc, eq, inArray } from "drizzle-orm";

import {
	analysis,
	combination,
	engineJob,
	gameFlag,
	linkedAccount,
	mistake,
	moveEval,
	positionEval,
	repertoireBase,
} from "#/server/db/schema.server";

import { drain, gameEvals, runOnce } from "../../scripts/fake-engine";
import { COMBINATION_BACKLOG_PER_SWEEP, runDerive } from "./derive.server";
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
		expect(await derive()).toEqual({
			games: 0,
			mistakesReady: 0,
			failed: 0,
			backlog: 0,
		});
		expect(await snapshot()).toEqual(once);

		await engine();
		await derive();
		const done = await snapshot();
		expect(await derive()).toEqual({
			games: 0,
			mistakesReady: 0,
			failed: 0,
			backlog: 0,
		});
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
		expect(new Set(backfillJobs.map((j) => j.priority))).toEqual(new Set([2]));
	});

	test("001 US3.4 queue.mistakes-before-next-game: a Backfill Game's Mistake checks run before that Player's next Game", async () => {
		/** A Player playing White in two Backfill Games, `games` newest first. */
		async function backfiller() {
			const p = await seedPlayer(t.db);
			const games: string[] = [];
			for (const day of [1, 2]) {
				const gameId = await seedGame(t.db, {
					white: p.username,
					black: "opp",
					endTime: new Date(Date.UTC(2026, 11, day)),
				});
				await linkGame(t.db, { ...p, gameId, colour: "white" });
				await enqueueGameAnalysis(t.db, {
					gameId,
					playerId: p.playerId,
					priority: 2,
				});
				games.unshift(gameId);
			}
			return { ...p, games };
		}
		const a = await backfiller();
		const b = await backfiller();

		/** Run the engine's next claim, then derive, and name the job it ran. */
		const done = new Set<string>();
		async function step() {
			expect(await runOnce(t.database.client)).toBe(true);
			await derive();
			const rows = await t.db
				.select({
					id: engineJob.id,
					kind: engineJob.kind,
					target: engineJob.target,
					playerId: engineJob.playerId,
				})
				.from(engineJob)
				.where(eq(engineJob.status, "done"));
			const ran = rows.filter((r) => !done.has(r.id));
			expect(ran).toHaveLength(1);
			const [job] = ran;
			if (!job) throw new Error("no job ran");
			done.add(job.id);
			return { ...job, gameId: job.target.split(":")[0] };
		}

		// Round-robin: each Player's newest Game, then the first Player's checks
		// of it, not their next Game.
		const first = await step();
		const second = await step();
		expect(first.kind).toBe("game");
		expect(second.kind).toBe("game");
		const [x, y] = first.playerId === a.playerId ? [a, b] : [b, a];
		expect(first.gameId).toBe(x.games[0]);
		expect(second.gameId).toBe(y.games[0]);
		const third = await step();
		expect(third).toMatchObject({
			kind: "moves",
			playerId: x.playerId,
			gameId: x.games[0],
		});

		// queue.new-games-first: a new Game and its checks still go before the Backfill.
		const fresh = await whiteGame(0);
		expect(await step()).toMatchObject({ kind: "game", gameId: fresh.gameId });
		const freshChecks = (await movesJobs(fresh.gameId)).length;
		expect(freshChecks).toBeGreaterThan(0);
		for (let i = 0; i < freshChecks; i += 1) {
			expect(await step()).toMatchObject({
				kind: "moves",
				gameId: fresh.gameId,
			});
		}

		// The rest of the Backfill: Players keep alternating while both have
		// work, and every check of a Game runs before that Player's next Game.
		const ran: Awaited<ReturnType<typeof step>>[] = [third];
		while (
			(
				await t.db
					.select()
					.from(engineJob)
					.where(eq(engineJob.status, "queued"))
			).length > 0
		) {
			ran.push(await step());
		}
		// queue.combination-after-backfill: the new Game's Combination checks
		// (class 1) go first; the Backfill's (class 5) wait for every Game and
		// first-move check.
		const combo = ran.map((j) => j.kind === "combination");
		const firstBackfillCombo = ran.findIndex(
			(j) => j.kind === "combination" && j.gameId !== fresh.gameId,
		);
		expect(firstBackfillCombo).toBeGreaterThan(0);
		expect(combo.slice(firstBackfillCombo).every(Boolean)).toBe(true);
		expect(
			ran
				.filter((j) => j.gameId === fresh.gameId)
				.every((j) => j.kind === "combination"),
		).toBe(true);
		const freshLast = ran.map((j) => j.gameId).lastIndexOf(fresh.gameId);
		expect(freshLast).toBeLessThan(
			ran.findIndex((j, i) => i > 0 && j.kind !== "combination"),
		);
		const rest = ran.filter((j) => j.kind !== "combination");
		for (const p of [x, y]) {
			const own = rest.filter((j) => j.playerId === p.playerId);
			const nextGame = own.findIndex((j) => j.kind === "game");
			expect(nextGame).toBeGreaterThan(0);
			expect(
				own
					.slice(0, nextGame)
					.every((j) => j.kind === "moves" && j.gameId === p.games[0]),
			).toBe(true);
			expect(own[nextGame]?.gameId).toBe(p.games[1]);
			expect(
				own
					.slice(nextGame + 1)
					.every((j) => j.kind === "moves" && j.gameId === p.games[1]),
			).toBe(true);
		}
		const lastOfShorter = Math.min(
			...[x, y].map((p) => rest.map((j) => j.playerId).lastIndexOf(p.playerId)),
		);
		for (let i = 1; i <= lastOfShorter; i += 1) {
			expect(rest[i]?.playerId).not.toBe(rest[i - 1]?.playerId);
		}
	}, 60_000);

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
					// The status line's pending count (005 status.live).
					["checks"],
					// Every invalidate also tells devices to pull (spec 004 mirror.automatic).
					["sync"],
				],
				source: null,
			},
		});
		expect(gameId).toBeTruthy();
	});

	async function comboJobs(gameId?: string) {
		const rows = await t.db
			.select()
			.from(engineJob)
			.where(eq(engineJob.kind, "combination"))
			.orderBy(asc(engineJob.target));
		return rows.filter((r) => !gameId || r.target.startsWith(`${gameId}:`));
	}

	/** Analyse, derive, check every Mistake position and derive again. */
	async function readyGame(priority: 0 | 2) {
		const g = await whiteGame(priority);
		await engine();
		await derive();
		await engine();
		await derive();
		return g;
	}

	test("001 US3.8 queue.combination-after-backfill: a new Game's ready Mistakes get their Combination checks at class 1, a Backfill Game's at class 5", async () => {
		const fresh = await readyGame(0);
		const backfill = await readyGame(2);
		const found = await mistakes(fresh.gameId);
		expect(found.length).toBeGreaterThan(0);
		expect(found.every((m) => m.ready)).toBe(true);

		const freshJobs = await comboJobs(fresh.gameId);
		expect(freshJobs.map((j) => j.target)).toEqual(
			found.map((m) => `${fresh.gameId}:${m.ply}`).sort(),
		);
		expect(new Set(freshJobs.map((j) => j.priority))).toEqual(new Set([1]));
		expect(new Set(freshJobs.map((j) => j.playerId))).toEqual(
			new Set([fresh.playerId]),
		);
		const backfillJobs = await comboJobs(backfill.gameId);
		expect(backfillJobs.length).toBe((await mistakes(backfill.gameId)).length);
		expect(new Set(backfillJobs.map((j) => j.priority))).toEqual(new Set([5]));
	}, 60_000);

	test("001 US4.7 analysis.combination-checks: a done check is stored once and never queued again, a failed one is not requeued", async () => {
		const { gameId } = await readyGame(2);
		const [first, second] = await comboJobs(gameId);
		if (!first || !second) throw new Error("two Mistakes expected");
		await t.db
			.update(engineJob)
			.set({ status: "failed" })
			.where(eq(engineJob.id, second.id));
		await engine();
		await derive();
		await derive();
		const after = await comboJobs(gameId);
		expect(after.length).toBe((await mistakes(gameId)).length);
		expect(after.find((j) => j.id === second.id)?.status).toBe("failed");
		const rows = await t.db
			.select()
			.from(combination)
			.where(eq(combination.gameId, gameId));
		expect(rows.length).toBe(after.length - 1);
	}, 60_000);

	test("001 US3.6 queue.combination-backlog: ready Mistakes with no checks get class-5 jobs, at most 500 per sweep, newest Game first", async () => {
		const p = await seedPlayer(t.db);
		const old = await seedGame(t.db, {
			white: p.username,
			black: "opp",
			endTime: new Date("2026-01-01T00:00:00Z"),
		});
		const recent = await seedGame(t.db, {
			white: p.username,
			black: "opp",
			endTime: new Date("2026-06-01T00:00:00Z"),
		});
		for (const gameId of [old, recent])
			await linkGame(t.db, { ...p, gameId, colour: "white" });
		const row = (gameId: string, ply: number) => ({
			gameId,
			ply,
			colour: "white" as const,
			fen: "8/8/8/8/8/8/8/K6k w - - 0 1",
			played: "a1a2",
			best: "a1b1",
			winBefore: 60,
			winAfter: 40,
			loss: 20,
			phase: "endgame" as const,
			tags: [],
			area: "endgame" as const,
			ready: true,
		});
		const plies = (n: number, from = 0) =>
			Array.from({ length: n }, (_, i) => from + 2 * i);
		await t.db.insert(mistake).values(plies(300).map((ply) => row(old, ply)));
		await t.db
			.insert(mistake)
			.values(plies(250).map((ply) => row(recent, ply)));
		// Not backlog: a Mistake with its checks, one whose check failed, one not ready.
		await t.db
			.insert(mistake)
			.values([
				row(recent, 1001),
				row(recent, 1003),
				{ ...row(recent, 1005), ready: false },
			]);
		await t.db.insert(combination).values({
			gameId: recent,
			ply: 1001,
			length: 1,
			tailPv: [],
			nodes: 1,
			engineVersion: "test",
		});
		await t.db.insert(engineJob).values({
			kind: "combination",
			target: `${recent}:1003`,
			playerId: p.playerId,
			priority: 5,
			status: "failed",
		});

		const first = await derive();
		expect(first.backlog).toBe(COMBINATION_BACKLOG_PER_SWEEP);
		const queued = (await comboJobs()).filter((j) => j.status === "queued");
		expect(new Set(queued.map((j) => j.priority))).toEqual(new Set([5]));
		expect(new Set(queued.map((j) => j.playerId))).toEqual(
			new Set([p.playerId]),
		);
		// The newer Game's 250 first, then 250 of the older one.
		expect(queued.filter((j) => j.target.startsWith(`${recent}:`)).length).toBe(
			250,
		);
		expect((await derive()).backlog).toBe(50);
		expect((await derive()).backlog).toBe(0);
		const targets = new Set((await comboJobs()).map((j) => j.target));
		expect(targets.has(`${recent}:1001`)).toBe(false);
		expect(targets.has(`${recent}:1005`)).toBe(false);
		expect(
			(await comboJobs()).filter((j) => j.target === `${recent}:1003`).length,
		).toBe(1);
	}, 60_000);

	test("004 mirror.combination: a done Combination check moves the Game's seq and tells the Player's devices once", async () => {
		const { gameId, playerId } = await readyGame(2);
		const seqOf = async () => {
			const [row] = (await t.database.client`
				select seq::text as seq from player_game where game_id = ${gameId}
			`) as { seq: string }[];
			return BigInt(row?.seq ?? "0");
		};
		const before = await seqOf();
		await engine();
		expect(await seqOf()).toBeGreaterThan(before);

		const sql = t.database.client;
		const heard: string[] = [];
		const sub = await sql.listen("chess_coach_events", (p) => heard.push(p));
		try {
			await derive();
			await Bun.sleep(100);
			const first = heard.length;
			expect(
				heard.map((h) => JSON.parse(h)).some((m) => m.to === playerId),
			).toBe(true);
			await derive();
			await Bun.sleep(100);
			expect(heard.length).toBe(first);
		} finally {
			await sub.unlisten();
		}
	}, 60_000);
});
