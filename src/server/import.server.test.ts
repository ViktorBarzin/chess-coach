import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	setDefaultTimeout,
	test,
} from "bun:test";
import { and, eq, sql } from "drizzle-orm";

import { makeGame } from "../../scripts/make-chesscom-fixtures";
import { backfillProgress } from "./backfill.server";
import { ChesscomBusy, createChesscomClient } from "./chesscom.server";
import {
	addLinkedPlayer,
	eligible,
	fixtureGames,
	type ImportEnv,
	NOW,
	newestIds,
	startImportEnv,
	testDatabaseUrl,
	testDeps,
} from "./chesscom.server.testing";
import {
	chesscomArchive,
	engineJob,
	game,
	importStatus,
	linkedAccount,
	player,
	playerGame,
} from "./db/schema.server";
import {
	maybeCheckOnOpen,
	runChesscomJob,
	scheduleChecks,
} from "./import.server";

// A Backfill of 300 Games parses each PGN with chess.js: a few seconds.
setDefaultTimeout(30_000);

const minutes = (n: number) => n * 60_000;
const after = (ms: number, from = NOW) => new Date(from.getTime() + ms);

describe.skipIf(!testDatabaseUrl)("chess.com import", () => {
	let env: ImportEnv;
	beforeAll(async () => {
		env = await startImportEnv("cc_import");
	}, 60_000);
	afterAll(async () => {
		await env?.stop();
	});
	beforeEach(async () => {
		await env.clear();
	});

	async function playerGames(playerId: string) {
		return env.db
			.select()
			.from(playerGame)
			.where(eq(playerGame.playerId, playerId));
	}

	async function account(playerId: string) {
		const [row] = await env.db
			.select()
			.from(linkedAccount)
			.where(
				and(
					eq(linkedAccount.playerId, playerId),
					eq(linkedAccount.active, true),
				),
			);
		return row;
	}

	async function backfilled(playerId: string, username: string) {
		await addLinkedPlayer(env.db, playerId, username);
		const deps = testDeps(env.db);
		await runChesscomJob(deps, { kind: "check", username });
		return deps;
	}

	test("001 US2.1 backfill.scope: the 300 most recent blitz and rapid Games, nothing else", async () => {
		await backfilled("p1", "fixtureplayer");

		const all = fixtureGames("fixtureplayer");
		expect(eligible(all).length).toBeGreaterThan(300);
		const rows = await playerGames("p1");
		expect(rows).toHaveLength(300);
		expect(rows.map((r) => r.gameId).sort()).toEqual(
			newestIds(eligible(all), 300),
		);
		expect(new Set(rows.map((r) => r.source))).toEqual(new Set(["backfill"]));
		expect(await account("p1")).toMatchObject({
			backfillTotal: 300,
			backfillState: "running",
			lastCheckAt: NOW,
		});
		const classes = await env.db
			.selectDistinct({ timeClass: game.timeClass })
			.from(game);
		expect(classes.map((c) => c.timeClass).sort()).toEqual(["blitz", "rapid"]);
		const jobs = await env.db
			.select()
			.from(engineJob)
			.where(eq(engineJob.playerId, "p1"));
		expect(jobs).toHaveLength(300);
		expect(new Set(jobs.map((j) => j.priority))).toEqual(new Set([2]));
		// The colour is the side the Linked Account played.
		const [one] = rows;
		const [g] = await env.db
			.select()
			.from(game)
			.where(eq(game.id, one?.gameId ?? ""));
		expect(g?.[one?.colour ?? "white"]).toBe("fixtureplayer");
	});

	test("001 US2.4 backfill.scope: fewer than 300 Games are all imported and the total equals them", async () => {
		await backfilled("p1", "smallplayer");

		const rows = await playerGames("p1");
		const games = eligible(fixtureGames("smallplayer"));
		expect(games).toHaveLength(40);
		expect(rows.map((r) => r.gameId).sort()).toEqual(newestIds(games, 40));
		expect(await account("p1")).toMatchObject({
			backfillTotal: 40,
			backfillState: "running",
		});
	});

	test("001 US2.5 backfill.scope: no blitz or rapid Games ends the Backfill at once", async () => {
		await backfilled("p1", "emptyplayer");

		expect(await playerGames("p1")).toHaveLength(0);
		expect(await account("p1")).toMatchObject({
			backfillTotal: 0,
			backfillState: "done",
		});
		const view = await backfillProgress(env.db, "p1", NOW);
		expect(view).toMatchObject({ state: "done", total: 0, noGames: true });
	});

	test("001 US2.6 import.new-games: a new Game of an active Player is imported at engine priority 0", async () => {
		const deps = await backfilled("p1", "fixtureplayer");
		await addLinkedPlayer(env.db, "idle", "smallplayer", {
			lastSeenAt: after(-8 * 86400_000),
		});
		await runChesscomJob(deps, { kind: "check", username: "smallplayer" });

		const played = makeGame({
			seed: 42,
			white: "FixturePlayer",
			black: "Someone",
			endTime: after(minutes(10)),
			timeClass: "rapid",
		});
		const idlePlayed = makeGame({
			seed: 43,
			white: "Other",
			black: "SmallPlayer",
			endTime: after(minutes(11)),
		});
		const bullet = makeGame({
			seed: 44,
			white: "FixturePlayer",
			black: "Someone",
			endTime: after(minutes(12)),
			timeClass: "bullet",
		});
		env.fake.addGame("fixtureplayer", played);
		env.fake.addGame("fixtureplayer", bullet);
		env.fake.addGame("smallplayer", idlePlayed);

		deps.at(after(minutes(16)));
		expect(await scheduleChecks(deps)).toBe(1);
		await runChesscomJob(deps, { kind: "check", username: "fixtureplayer" });
		deps.at(after(86400_000 + minutes(1)));
		await runChesscomJob(deps, { kind: "check", username: "smallplayer" });

		const [row] = await env.db
			.select()
			.from(playerGame)
			.where(eq(playerGame.gameId, played.uuid));
		expect(row).toMatchObject({
			playerId: "p1",
			source: "new",
			colour: "white",
		});
		expect((await playerGames("p1")).length).toBe(301);
		const [job] = await env.db
			.select()
			.from(engineJob)
			.where(eq(engineJob.target, played.uuid));
		expect(job).toMatchObject({ kind: "game", priority: 0, playerId: "p1" });
		const [idleJob] = await env.db
			.select()
			.from(engineJob)
			.where(eq(engineJob.target, idlePlayed.uuid));
		expect(idleJob).toMatchObject({ priority: 2, playerId: "idle" });
		expect(
			await env.db.select().from(game).where(eq(game.id, bullet.uuid)),
		).toHaveLength(0);
		expect((await account("p1"))?.lastCheckAt).toEqual(after(minutes(16)));
	});

	test("001 US2.7 import.active-cadence: opening the app checks after 5 minutes; the cron every 15 minutes or daily", async () => {
		const deps = testDeps(env.db);
		await addLinkedPlayer(env.db, "fresh", "freshuser");
		await addLinkedPlayer(env.db, "a1", "active10");
		await addLinkedPlayer(env.db, "a2", "active16");
		await addLinkedPlayer(env.db, "i1", "idle2h", {
			lastSeenAt: after(-30 * 86400_000),
		});
		await addLinkedPlayer(env.db, "i2", "idle25h", {
			lastSeenAt: after(-30 * 86400_000),
		});
		const checked = async (playerId: string, ago: number) =>
			env.db
				.update(linkedAccount)
				.set({ lastCheckAt: after(-ago) })
				.where(eq(linkedAccount.playerId, playerId));
		await checked("a1", minutes(10));
		await checked("a2", minutes(16));
		await checked("i1", minutes(120));
		await checked("i2", minutes(25 * 60));

		expect(await scheduleChecks(deps)).toBe(3);
		expect(deps.sent.map((s) => s.opts?.singletonKey).sort()).toEqual([
			"active16",
			"freshuser",
			"idle25h",
		]);
		for (const s of deps.sent)
			expect(s).toMatchObject({
				queue: "chesscom",
				data: { kind: "check", username: s.opts?.singletonKey },
			});

		deps.sent.length = 0;
		await maybeCheckOnOpen(env.db, deps.send, "a1", NOW);
		expect(deps.sent).toEqual([
			{
				queue: "chesscom",
				data: { kind: "check", username: "active10" },
				opts: { singletonKey: "active10" },
			},
		]);
		deps.sent.length = 0;
		await checked("a1", minutes(4));
		await maybeCheckOnOpen(env.db, deps.send, "a1", NOW);
		await maybeCheckOnOpen(env.db, deps.send, "nobody", NOW);
		expect(deps.sent).toEqual([]);
	});

	test("import.serial-requests: concurrent callers in two processes never overlap", async () => {
		const slow = await startImportEnv("cc_serial", { delayMs: 25 });
		try {
			const a = createChesscomClient(slow.db);
			const b = createChesscomClient(slow.otherDb);
			await Promise.all([
				a.checkUsername("fixtureplayer"),
				b.checkUsername("smallplayer"),
				a.archives("fixtureplayer"),
				b.archives("rivalplayer"),
				a.month("fixtureplayer", "2026/11", null),
				b.month("smallplayer", "2026/12", null),
			]);
			const requests = slow.fake.requests();
			expect(requests).toHaveLength(6);
			expect(slow.fake.maxInFlight()).toBe(1);
			const spans = requests
				.map((r) => [r.startedAt, r.endedAt] as const)
				.sort((x, y) => x[0] - y[0]);
			for (let i = 1; i < spans.length; i++)
				expect(spans[i]?.[0]).toBeGreaterThanOrEqual(spans[i - 1]?.[1] ?? 0);
		} finally {
			await slow.stop();
			process.env.CHESSCOM_BASE_URL = env.fake.url;
		}
	}, 30_000);

	test("import.conditional-fetch: closed months once, the current month with its tag, the previous month again on day 1", async () => {
		const deps = await backfilled("p1", "fixtureplayer");
		const first = env.fake.requests().map((r) => [r.path, r.ifNoneMatch]);
		expect(first).toEqual([
			["/pub/player/fixtureplayer/games/archives", null],
			["/pub/player/fixtureplayer/games/2026/12", null],
			["/pub/player/fixtureplayer/games/2026/11", null],
			["/pub/player/fixtureplayer/games/2026/10", null],
			["/pub/player/fixtureplayer/games/2026/09", null],
		]);
		const archive = await env.db
			.select()
			.from(chesscomArchive)
			.where(eq(chesscomArchive.username, "fixtureplayer"));
		expect(
			archive
				.map((a) => [a.month, a.complete, a.etag?.startsWith('W/"')])
				.sort(),
		).toEqual([
			["2026/09", true, true],
			["2026/10", true, true],
			["2026/11", true, true],
			["2026/12", false, true],
		]);
		const decemberTag =
			archive.find((a) => a.month === "2026/12")?.etag ?? null;

		// An unchanged current month costs a 304 and nothing else.
		env.fake.reset();
		deps.at(after(minutes(20)));
		await runChesscomJob(deps, { kind: "check", username: "fixtureplayer" });
		expect(
			env.fake.requests().map((r) => [r.path, r.ifNoneMatch, r.status]),
		).toEqual([["/pub/player/fixtureplayer/games/2026/12", decemberTag, 304]]);

		// A second Player's Backfill of the same username reads complete months from the database.
		env.fake.reset();
		await addLinkedPlayer(env.db, "p2", "fixtureplayer");
		await runChesscomJob(deps, { kind: "check", username: "fixtureplayer" });
		expect(env.fake.requests().map((r) => r.path)).toEqual([
			"/pub/player/fixtureplayer/games/archives",
			"/pub/player/fixtureplayer/games/2026/12",
		]);
		expect(await playerGames("p2")).toHaveLength(300);

		// Month change: a Game filed late in December is found on 1 January.
		const late = makeGame({
			seed: 77,
			white: "Someone",
			black: "FixturePlayer",
			endTime: new Date("2026-12-31T23:58:00Z"),
		});
		env.fake.reset();
		env.fake.addGame("fixtureplayer", late);
		const jan1 = new Date("2027-01-01T05:00:00Z");
		await env.db
			.update(linkedAccount)
			.set({ lastCheckAt: new Date("2026-12-31T23:50:00Z") });
		deps.at(jan1);
		await runChesscomJob(deps, { kind: "check", username: "fixtureplayer" });
		expect(
			env.fake.requests().map((r) => [r.path, r.ifNoneMatch !== null]),
		).toEqual([
			["/pub/player/fixtureplayer/games/2026/12", true],
			["/pub/player/fixtureplayer/games/2027/01", false],
		]);
		expect(
			(await playerGames("p1")).find((r) => r.gameId === late.uuid)?.source,
		).toBe("new");

		// Later on day 1 the previous month is asked again, with its tag.
		let mark = env.fake.requests().length;
		deps.at(after(minutes(30), jan1));
		await env.db
			.update(linkedAccount)
			.set({ lastCheckAt: new Date("2026-12-31T23:59:00Z") });
		await runChesscomJob(deps, { kind: "check", username: "fixtureplayer" });
		expect(
			env.fake
				.requests()
				.slice(mark)
				.map((r) => [r.path, r.status]),
		).toEqual([
			["/pub/player/fixtureplayer/games/2026/12", 304],
			["/pub/player/fixtureplayer/games/2027/01", 304],
		]);

		// On day 2 the closed, complete December is never fetched again.
		mark = env.fake.requests().length;
		deps.at(new Date("2027-01-02T09:00:00Z"));
		await env.db
			.update(linkedAccount)
			.set({ lastCheckAt: new Date("2026-12-31T23:59:00Z") });
		await runChesscomJob(deps, { kind: "check", username: "fixtureplayer" });
		expect(
			env.fake
				.requests()
				.slice(mark)
				.map((r) => r.path),
		).toEqual(["/pub/player/fixtureplayer/games/2027/01"]);
	});

	test("import.backs-off: a refusal pauses all requests with waits that double from 60 s to 30 min", async () => {
		await addLinkedPlayer(env.db, "p1", "smallplayer");
		const deps = testDeps(env.db);
		const status = async () => {
			const [row] = await env.db.select().from(importStatus);
			return row;
		};
		const dbNow = async () => {
			const [row] = (await env.db.execute(
				sql`select now() as now`,
			)) as unknown as {
				now: Date | string;
			}[];
			return new Date(row?.now ?? 0);
		};

		env.fake.fail(429, 1);
		const before = await dbNow();
		await runChesscomJob(deps, { kind: "check", username: "smallplayer" });
		expect(env.fake.requests().map((r) => r.status)).toEqual([429]);
		const first = await status();
		expect(first).toMatchObject({ backoffS: 60, lastStatus: 429 });
		const wait = (first?.delayedUntil?.getTime() ?? 0) - before.getTime();
		expect(wait).toBeGreaterThanOrEqual(59_000);
		expect(wait).toBeLessThanOrEqual(61_000);
		expect(await playerGames("p1")).toHaveLength(0);
		expect((await account("p1"))?.backfillTotal).toBeNull();

		// While delayed: no request goes out, the Player sees the delay, the cron waits.
		const client = createChesscomClient(env.db);
		await expect(client.checkUsername("smallplayer")).rejects.toBeInstanceOf(
			ChesscomBusy,
		);
		await client.checkUsername("smallplayer").catch((e: ChesscomBusy) => {
			expect(e.retryAt).toEqual(first?.delayedUntil as Date);
			expect(e.status).toBe(429);
		});
		expect(env.fake.requests()).toHaveLength(1);
		const view = await backfillProgress(env.db, "p1", before);
		expect(view.delayedUntil).toBe(first?.delayedUntil?.toISOString() ?? "");
		expect(await scheduleChecks(testDeps(env.db, before))).toBe(0);

		const expire = () =>
			env.db.update(importStatus).set({ delayedUntil: new Date(0) });
		await expire();
		env.fake.fail(503, 1);
		await runChesscomJob(deps, { kind: "check", username: "smallplayer" });
		expect((await status())?.backoffS).toBe(120);

		await env.db
			.update(importStatus)
			.set({ backoffS: 1500, delayedUntil: new Date(0) });
		env.fake.fail(500, 1);
		await expect(client.archives("smallplayer")).rejects.toBeInstanceOf(
			ChesscomBusy,
		);
		expect((await status())?.backoffS).toBe(1800);
		await expire();
		env.fake.fail(502, 1);
		await expect(client.archives("smallplayer")).rejects.toBeInstanceOf(
			ChesscomBusy,
		);
		expect((await status())?.backoffS).toBe(1800);

		// A success resets the backoff, and the Backfill goes on.
		await expire();
		await runChesscomJob(deps, { kind: "check", username: "smallplayer" });
		expect(await status()).toMatchObject({ backoffS: 0, delayedUntil: null });
		expect(await playerGames("p1")).toHaveLength(40);

		// No answer at all counts as an error too.
		const offline = createChesscomClient(env.db, {
			fetch: (async () => {
				throw new TypeError("connection refused");
			}) as unknown as typeof fetch,
		});
		await expect(offline.archives("smallplayer")).rejects.toMatchObject({
			name: "ChesscomBusy",
			status: 0,
		});
		expect((await status())?.backoffS).toBe(60);
	});

	test("import.one-copy: a Game two linked usernames played is stored and queued once", async () => {
		await backfilled("p1", "fixtureplayer");
		await backfilled("p2", "rivalplayer");

		const shared = fixtureGames("rivalplayer").filter(
			(g) =>
				g.white.username === "FixturePlayer" ||
				g.black.username === "FixturePlayer",
		);
		expect(shared).toHaveLength(5);
		for (const g of shared) {
			expect(
				await env.db.select().from(game).where(eq(game.id, g.uuid)),
			).toHaveLength(1);
			const owners = await env.db
				.select({ playerId: playerGame.playerId, colour: playerGame.colour })
				.from(playerGame)
				.where(eq(playerGame.gameId, g.uuid));
			expect(owners.map((o) => o.playerId).sort()).toEqual(["p1", "p2"]);
			expect(new Set(owners.map((o) => o.colour)).size).toBe(2);
			expect(
				await env.db
					.select()
					.from(engineJob)
					.where(eq(engineJob.target, g.uuid)),
			).toHaveLength(1);
		}
		expect(await playerGames("p2")).toHaveLength(8);
	});

	test("backfill.scope: a Game the Player holds under an earlier username is not counted for the new one", async () => {
		await backfilled("p1", "fixtureplayer");
		await env.db
			.update(linkedAccount)
			.set({ active: false, setAsideAt: NOW })
			.where(eq(linkedAccount.username, "fixtureplayer"));
		await backfilled("p1", "rivalplayer");

		const rows = (await playerGames("p1")).filter(
			(r) => r.username === "rivalplayer",
		);
		// 8 rivalplayer Games, 5 of them already held under fixtureplayer.
		expect(rows).toHaveLength(3);
		expect(await account("p1")).toMatchObject({
			username: "rivalplayer",
			backfillTotal: 3,
			backfillState: "running",
		});
	});

	test("import.skips-others: bullet, daily, variant and custom-start Games are never stored", async () => {
		await backfilled("p1", "fixtureplayer");
		await backfilled("p2", "emptyplayer");
		const skipped = fixtureGames("fixtureplayer")
			.concat(fixtureGames("emptyplayer"))
			.filter((g) => !eligible([g]).length);
		expect(new Set(skipped.map((g) => g.time_class))).toEqual(
			new Set(["bullet", "daily", "blitz"]),
		);
		expect(skipped.some((g) => g.rules === "chess960")).toBe(true);
		expect(
			skipped.some((g) => g.rules === "chess" && g.time_class === "blitz"),
		).toBe(true);
		for (const g of skipped)
			expect(
				await env.db.select().from(game).where(eq(game.id, g.uuid)),
			).toHaveLength(0);
	});

	test("import.identifies-app: every request names the app, its URL and a contact address", async () => {
		await backfilled("p1", "smallplayer");
		const requests = env.fake.requests();
		expect(requests.length).toBeGreaterThan(0);
		for (const r of requests) {
			expect(r.userAgent).toMatch(
				/^chess-coach\/\S+ \(\+https:\/\/chess\.viktorbarzin\.me; chess-coach@viktorbarzin\.me\)$/,
			);
			expect(r.accept).toBe("application/json");
		}
	});

	test("import.new-games: a set-aside account is not checked", async () => {
		await backfilled("p1", "smallplayer");
		await env.db.update(linkedAccount).set({ active: false, setAsideAt: NOW });
		env.fake.reset();
		await runChesscomJob(testDeps(env.db), {
			kind: "check",
			username: "smallplayer",
		});
		expect(env.fake.requests()).toHaveLength(0);
		const [p] = await env.db.select().from(player);
		expect(p?.id).toBe("p1");
	});
});
