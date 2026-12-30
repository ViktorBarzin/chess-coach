import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	setDefaultTimeout,
	test,
} from "bun:test";
import { SQL } from "bun";
import { and, eq } from "drizzle-orm";

import { app } from "#/app.config";
import { makeGame } from "../../scripts/make-chesscom-fixtures";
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
	engineJob,
	game,
	importCheck,
	importCheckGame,
	importStatus,
	linkedAccount,
} from "./db/schema.server";
import { runChesscomJob, scheduleChecks } from "./import.server";
import {
	CHECK_RUNNING_MS,
	checkNowFor,
	checkStatusFor,
	DEFAULT_POSITIONS_PER_SECOND,
	etaFor,
	publishGameClaimed,
	startCheck,
} from "./import-check.server";

setDefaultTimeout(30_000);

const seconds = (n: number) => n * 1000;
const minutes = (n: number) => n * 60_000;
const after = (ms: number, from = NOW) => new Date(from.getTime() + ms);

describe.skipIf(!testDatabaseUrl)("Import Checks", () => {
	let env: ImportEnv;
	beforeAll(async () => {
		env = await startImportEnv("cc_check");
	}, 60_000);
	afterAll(async () => {
		await env?.stop();
	});
	beforeEach(async () => {
		await env.clear();
	});

	/** A Player past the Backfill whose last Import Check was 2 minutes ago. */
	async function checkedPlayer(playerId = "p1", username = "smallplayer") {
		await addLinkedPlayer(env.db, playerId, username);
		await env.db
			.update(linkedAccount)
			.set({
				backfillState: "done",
				backfillTotal: 0,
				lastCheckAt: after(-minutes(2)),
			})
			.where(eq(linkedAccount.playerId, playerId));
	}

	/** A Game on the fake chess.com that ended `agoMs` before NOW. */
	function played(seed: number, agoMs = minutes(1)) {
		const g = makeGame({
			seed,
			white: "SmallPlayer",
			black: "Someone",
			endTime: after(-agoMs),
		});
		env.fake.addGame("smallplayer", g);
		return g.uuid;
	}

	async function checks(username = "smallplayer") {
		return env.db
			.select()
			.from(importCheck)
			.where(eq(importCheck.username, username));
	}

	async function checkGames(checkId: string) {
		const rows = await env.db
			.select({ gameId: importCheckGame.gameId })
			.from(importCheckGame)
			.where(eq(importCheckGame.checkId, checkId));
		return rows.map((r) => r.gameId).sort();
	}

	test("005 US1.1 check.button: a tap queues the app's own check at once, which records an Import Check started by the Player", async () => {
		await checkedPlayer();
		const id = played(501);
		const deps = testDeps(env.db);

		expect(await checkNowFor(env.db, deps.send, "p1", NOW)).toEqual({
			state: "started",
		});
		expect(deps.sent).toEqual([
			{
				queue: "chesscom",
				data: { kind: "check", username: "smallplayer", startedBy: "player" },
				opts: { singletonKey: "smallplayer" },
			},
		]);
		// Nothing went to chess.com from the tap itself.
		expect(env.fake.requests()).toHaveLength(0);

		const sent = deps.sent[0]?.data as { username: string };
		await runChesscomJob(deps, {
			kind: "check",
			username: sent.username,
			startedBy: "player",
		});
		const [row] = await checks();
		expect(row).toMatchObject({
			startedBy: "player",
			startedAt: NOW,
			finishedAt: NOW,
			failedAt: null,
		});
		expect(await checkGames(row?.id ?? "")).toEqual([id]);

		const status = await checkStatusFor(env.db, "p1", after(seconds(5)));
		expect(status.latest).toEqual({
			startedBy: "player",
			startedAt: NOW.toISOString(),
			state: "finished",
			finishedAt: NOW.toISOString(),
			newGames: 1,
			pending: 1,
		});
		expect(status.cooldownUntil).toBe(after(minutes(1)).toISOString());
		expect(Object.keys(status.eta)).toEqual([id]);
	});

	test("005 US1.2 status.line: 2 new Games, 1 being Analysed and 1 Analysed, count 2 found and 1 pending", async () => {
		await checkedPlayer();
		const ids = [played(511), played(512, minutes(1.5))];
		const deps = testDeps(env.db);
		await runChesscomJob(deps, { kind: "check", username: "smallplayer" });

		const [row] = await checks();
		expect(await checkGames(row?.id ?? "")).toEqual([...ids].sort());
		await env.db
			.update(analysis)
			.set({ state: "running" })
			.where(eq(analysis.gameId, ids[0] as string));
		await env.db
			.update(analysis)
			.set({ state: "done", derivedAt: NOW })
			.where(eq(analysis.gameId, ids[1] as string));

		const status = await checkStatusFor(env.db, "p1", after(seconds(10)));
		expect(status.latest).toMatchObject({
			startedBy: "app",
			state: "finished",
			newGames: 2,
			pending: 1,
		});
		// A check that finds nothing reads "no new Games".
		deps.at(after(minutes(20)));
		await runChesscomJob(deps, { kind: "check", username: "smallplayer" });
		expect(
			(await checkStatusFor(env.db, "p1", after(minutes(20)))).latest,
		).toMatchObject({ state: "finished", newGames: 0, pending: 0 });
	});

	test("005 US1.3 check.cooldown: a second tap within 1 minute is refused with when it can be used again", async () => {
		await checkedPlayer();
		const deps = testDeps(env.db);
		expect((await checkNowFor(env.db, deps.send, "p1", NOW)).state).toBe(
			"started",
		);
		expect(
			await checkNowFor(env.db, deps.send, "p1", after(seconds(30))),
		).toEqual({ state: "cooldown", until: after(minutes(1)).toISOString() });
		expect(
			(await checkStatusFor(env.db, "p1", after(seconds(30)))).cooldownUntil,
		).toBe(after(minutes(1)).toISOString());
		expect(deps.sent).toHaveLength(1);

		expect(
			(await checkNowFor(env.db, deps.send, "p1", after(seconds(61)))).state,
		).toBe("started");
		expect(deps.sent).toHaveLength(2);
		expect(
			(await checkStatusFor(env.db, "p1", after(seconds(122)))).cooldownUntil,
		).toBeNull();
	});

	test("005 US1.5 check.respects-backoff: while chess.com asks to wait, a tap sends nothing and the status says when the next check runs", async () => {
		await checkedPlayer();
		const until = after(minutes(5));
		await env.db.update(importStatus).set({ delayedUntil: until });
		const deps = testDeps(env.db);

		expect(await checkNowFor(env.db, deps.send, "p1", NOW)).toEqual({
			state: "backoff",
			until: until.toISOString(),
		});
		expect(deps.sent).toHaveLength(0);
		expect(env.fake.requests()).toHaveLength(0);
		const status = await checkStatusFor(env.db, "p1", NOW);
		expect(status.backoffUntil).toBe(until.toISOString());
		// The refusal starts no cooldown.
		expect(status.cooldownUntil).toBeNull();
	});

	test("005 US1.6 check.one-at-a-time: a tap during the app's own check starts none and the status follows the running one", async () => {
		await checkedPlayer();
		await startCheck(env.db, "smallplayer", "app", after(-seconds(5)));
		const deps = testDeps(env.db);

		expect(await checkNowFor(env.db, deps.send, "p1", NOW)).toEqual({
			state: "running",
		});
		expect(deps.sent).toHaveLength(0);
		expect((await checkStatusFor(env.db, "p1", NOW)).latest).toMatchObject({
			startedBy: "app",
			state: "running",
			finishedAt: null,
		});

		// A check whose job died without an end stops counting after 15 minutes.
		const later = after(CHECK_RUNNING_MS);
		expect((await checkStatusFor(env.db, "p1", later)).latest).toMatchObject({
			state: "failed",
		});
		expect((await checkNowFor(env.db, deps.send, "p1", later)).state).toBe(
			"started",
		);
	});

	test("005 status.line: a check chess.com refuses ends failed with the reason, and the job still ends quietly", async () => {
		await checkedPlayer();
		env.fake.fail(429, 1);
		const deps = testDeps(env.db);
		await runChesscomJob(deps, {
			kind: "check",
			username: "smallplayer",
			startedBy: "player",
		});
		const [row] = await checks();
		expect(row).toMatchObject({
			startedBy: "player",
			finishedAt: null,
			failedAt: NOW,
			failure: "chess.com 429",
		});
		const status = await checkStatusFor(env.db, "p1", NOW);
		expect(status.latest).toMatchObject({
			state: "failed",
			finishedAt: NOW.toISOString(),
		});
		expect(status.backoffUntil).not.toBeNull();
	});

	test("005 check.automatic-unchanged: the cron sends the same check as before, recorded as started by the app; a Backfill alone writes none", async () => {
		await checkedPlayer();
		await env.db
			.update(linkedAccount)
			.set({ lastCheckAt: after(-minutes(16)) })
			.where(eq(linkedAccount.playerId, "p1"));
		await addLinkedPlayer(env.db, "p2", "fixtureplayer");
		const deps = testDeps(env.db);
		expect(await scheduleChecks(deps)).toBe(2);
		expect(
			deps.sent
				.map((s) => s.data as { kind: string; username: string })
				.sort((x, y) => x.username.localeCompare(y.username)),
		).toEqual([
			{ kind: "check", username: "fixtureplayer" },
			{ kind: "check", username: "smallplayer" },
		]);
		await runChesscomJob(deps, { kind: "check", username: "smallplayer" });
		await runChesscomJob(deps, { kind: "check", username: "fixtureplayer" });
		expect((await checks()).map((c) => c.startedBy)).toEqual(["app"]);
		expect(await checks("fixtureplayer")).toHaveLength(0);
	});

	test("005 push.new-games-only: only the Games a check queues at priority 0 are its new Games", async () => {
		await checkedPlayer();
		await env.db
			.update(linkedAccount)
			.set({ lastCheckAt: after(-minutes(3 * 24 * 60)) })
			.where(eq(linkedAccount.playerId, "p1"));
		const fresh = played(521);
		const old = played(522, minutes(2 * 24 * 60));
		await runChesscomJob(testDeps(env.db), {
			kind: "check",
			username: "smallplayer",
		});
		const [row] = await checks();
		expect(await checkGames(row?.id ?? "")).toEqual([fresh]);
		const jobs = await env.db
			.select({ target: engineJob.target, priority: engineJob.priority })
			.from(engineJob)
			.where(eq(engineJob.kind, "game"));
		expect(jobs.find((j) => j.target === old)?.priority).toBe(2);
	});

	test("005 status.live: a check tells every Player linked to the username when it starts and ends", async () => {
		await checkedPlayer("p1");
		await checkedPlayer("p2");
		const listener = new SQL({ url: env.url, max: 1 });
		const heard: { to: string; event: { keys: unknown[] } }[] = [];
		const sub = await listener.listen(app.realtimeChannel, (p) =>
			heard.push(JSON.parse(p)),
		);
		try {
			await runChesscomJob(testDeps(env.db), {
				kind: "check",
				username: "smallplayer",
			});
			await Bun.sleep(150);
		} finally {
			await sub.unlisten();
			await listener.close();
		}
		const checksTo = (to: string) =>
			heard.filter(
				(h) =>
					h.to === to &&
					h.event.keys.some((k) => JSON.stringify(k) === '["checks"]'),
			).length;
		expect(checksTo("p1")).toBe(2);
		expect(checksTo("p2")).toBe(2);
	});

	test("005 list.live: a claimed new Game tells its Players to refresh", async () => {
		await checkedPlayer();
		played(531);
		await runChesscomJob(testDeps(env.db), {
			kind: "check",
			username: "smallplayer",
		});
		const [job] = await env.db
			.select({ id: engineJob.id })
			.from(engineJob)
			.where(eq(engineJob.kind, "game"));
		const listener = new SQL({ url: env.url, max: 1 });
		const heard: { to: string; event: { keys: unknown[] } }[] = [];
		const sub = await listener.listen(app.realtimeChannel, (p) =>
			heard.push(JSON.parse(p)),
		);
		try {
			await publishGameClaimed(env.db, job?.id ?? "");
			await publishGameClaimed(env.db, "not-a-uuid");
			await Bun.sleep(150);
		} finally {
			await sub.unlisten();
			await listener.close();
		}
		expect(heard).toEqual([
			{
				to: "p1",
				event: {
					type: "invalidate",
					keys: [["checks"], ["sync"]],
					source: null,
				},
			} as never,
		]);
	});

	test("005 US2.2 report.eta: minutes left come from the positions left and the speed of recent deep Analyses, never under 1", async () => {
		await checkedPlayer();
		const ids = [
			played(541),
			played(542, minutes(1.2)),
			played(543, minutes(1.4)),
		];
		await runChesscomJob(testDeps(env.db), {
			kind: "check",
			username: "smallplayer",
		});
		const plies = async (id: string) => {
			const [g] = await env.db
				.select({ moves: game.moves })
				.from(game)
				.where(eq(game.id, id));
			return (g?.moves.length ?? 0) + 1;
		};
		const [a, b, c] = ids as [string, string, string];
		// Claim order is creation order: c ran first, b is next, then a.
		const jobs = await env.db
			.select({ id: engineJob.id, target: engineJob.target })
			.from(engineJob)
			.where(and(eq(engineJob.kind, "game"), eq(engineJob.priority, 0)));
		const order = [c, b, a];
		for (const [i, target] of order.entries())
			await env.db
				.update(engineJob)
				.set({ createdAt: after(seconds(i)) })
				.where(and(eq(engineJob.kind, "game"), eq(engineJob.target, target)));
		expect(jobs).toHaveLength(3);

		// No deep Analysis lately: the fallback speed.
		await env.db
			.update(engineJob)
			.set({ status: "running" })
			.where(eq(engineJob.target, c));
		await env.db
			.update(analysis)
			.set({ state: "running", startedAt: NOW, pliesDone: 10 })
			.where(eq(analysis.gameId, c));
		const pc = await plies(c);
		const pb = await plies(b);
		const pa = await plies(a);
		const minutesAt = (positions: number, perSecond: number) =>
			Math.max(1, Math.ceil(positions / perSecond / 60));
		expect(await etaFor(env.db, "p1", NOW)).toEqual({
			[c]: minutesAt(pc - 10, DEFAULT_POSITIONS_PER_SECOND),
			[b]: minutesAt(pc - 10 + pb, DEFAULT_POSITIONS_PER_SECOND),
			[a]: minutesAt(pc - 10 + pb + pa, DEFAULT_POSITIONS_PER_SECOND),
		});

		// A deep Analysis of 81 positions in 81 s: 1 position per second.
		await env.db.insert(game).values({
			id: "speed",
			url: "https://www.chess.com/game/live/speed",
			white: "x",
			black: "y",
			whiteRating: 1500,
			blackRating: 1500,
			timeClass: "blitz",
			timeControl: "180",
			endTime: after(-minutes(60)),
			whiteResult: "win",
			blackResult: "resigned",
			moves: Array.from({ length: 80 }, () => "e2e4"),
			clocksCs: null,
			pgn: "",
		});
		await env.db.insert(analysis).values({
			gameId: "speed",
			state: "done",
			budget: "deep",
			startedAt: after(-seconds(200)),
			finishedAt: after(-seconds(119)),
		});
		const eta = await etaFor(env.db, "p1", NOW);
		expect(eta[c]).toBe(minutesAt(pc - 10, 1));
		expect(eta[a]).toBe(minutesAt(pc - 10 + pb + pa, 1));

		// Every position searched but not done yet: still 1 minute, never 0.
		await env.db
			.update(analysis)
			.set({ pliesDone: pc })
			.where(eq(analysis.gameId, c));
		expect((await etaFor(env.db, "p1", NOW))[c]).toBe(1);

		// Another Player's view of the same queue has no entry for these Games.
		await addLinkedPlayer(env.db, "p9", "fixtureplayer");
		expect(await etaFor(env.db, "p9", NOW)).toEqual({});
		// The status line carries the same estimate.
		expect((await checkStatusFor(env.db, "p1", NOW)).eta[c]).toBe(1);
	});
});
