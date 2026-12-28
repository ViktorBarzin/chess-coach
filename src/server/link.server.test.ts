import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	setDefaultTimeout,
	test,
} from "bun:test";
import { and, eq } from "drizzle-orm";

import { makeGame } from "../../scripts/make-chesscom-fixtures";
import {
	type ImportEnv,
	NOW,
	startImportEnv,
	testDatabaseUrl,
	testDeps,
} from "./chesscom.server.testing";
import {
	engineJob,
	linkedAccount,
	player,
	playerGame,
} from "./db/schema.server";
import { runChesscomJob } from "./import.server";
import { linkAccount } from "./link.server";
import { meView } from "./player.server";

// A Backfill of 300 Games parses each PGN with chess.js: a few seconds.
setDefaultTimeout(30_000);

const after = (ms: number, from = NOW) => new Date(from.getTime() + ms);
const DAY = 86400_000;

describe.skipIf(!testDatabaseUrl)("Linked Account", () => {
	let env: ImportEnv;
	beforeAll(async () => {
		env = await startImportEnv("cc_link");
	}, 60_000);
	afterAll(async () => {
		await env?.stop();
	});
	beforeEach(async () => {
		await env.clear();
		await env.db.insert(player).values([{ id: "p1" }, { id: "p2" }]);
	});

	async function rows(playerId: string) {
		return env.db
			.select()
			.from(linkedAccount)
			.where(eq(linkedAccount.playerId, playerId));
	}

	async function games(playerId: string, username?: string) {
		return env.db
			.select()
			.from(playerGame)
			.where(
				and(
					eq(playerGame.playerId, playerId),
					...(username ? [eq(playerGame.username, username)] : []),
				),
			);
	}

	/** Link and run the queued check, as the jobs pod would. */
	async function linkAndImport(playerId: string, username: string, at = NOW) {
		const deps = testDeps(env.db, at);
		const result = await linkAccount(env.db, deps.send, playerId, username, at);
		for (const job of deps.sent)
			if (job.queue === "chesscom")
				await runChesscomJob(
					deps,
					job.data as { kind: "check"; username: string },
				);
		return { result, deps };
	}

	test("001 US1.3 link.checks-username: a username that exists is linked and its Backfill starts", async () => {
		const deps = testDeps(env.db);
		const result = await linkAccount(
			env.db,
			deps.send,
			"p1",
			" FixturePlayer ",
			NOW,
		);

		expect(result).toEqual({
			kind: "linked",
			username: "fixtureplayer",
			resumed: false,
		});
		expect(await rows("p1")).toMatchObject([
			{
				username: "fixtureplayer",
				active: true,
				linkedAt: NOW,
				backfillState: "running",
				backfillTotal: null,
			},
		]);
		expect(deps.sent).toEqual([
			{
				queue: "chesscom",
				data: { kind: "check", username: "fixtureplayer" },
				opts: { singletonKey: "fixtureplayer" },
			},
			{
				queue: "focus-weekly",
				data: { playerId: "p1", backfillDone: true },
			},
		]);
		expect(env.fake.requests().map((r) => r.path)).toEqual([
			"/pub/player/fixtureplayer",
		]);
	});

	test("001 US1.4 link.checks-username: an unknown or malformed username is refused and nothing is linked", async () => {
		const deps = testDeps(env.db);
		expect(
			await linkAccount(env.db, deps.send, "p1", "NoSuchUser", NOW),
		).toEqual({
			kind: "not_found",
			username: "nosuchuser",
		});
		for (const bad of ["ab", "has space", "x".repeat(26), "semi;colon", ""])
			expect(await linkAccount(env.db, deps.send, "p1", bad, NOW)).toEqual({
				kind: "invalid",
			});
		expect(await rows("p1")).toEqual([]);
		expect(deps.sent).toEqual([]);
		expect(env.fake.requests()).toHaveLength(1);

		env.fake.fail(429, 1);
		const busy = await linkAccount(
			env.db,
			deps.send,
			"p1",
			"FixturePlayer",
			NOW,
		);
		expect(busy.kind).toBe("chesscom_busy");
		expect(await rows("p1")).toEqual([]);
	});

	test("001 US1.5 link.shared-username: two Players link one username and each has their own Games", async () => {
		await linkAndImport("p1", "smallplayer");
		const second = await linkAndImport("p2", "SmallPlayer");

		expect(second.result).toEqual({
			kind: "linked",
			username: "smallplayer",
			resumed: false,
		});
		const mine = await games("p1");
		const theirs = await games("p2");
		expect(mine).toHaveLength(40);
		expect(theirs).toHaveLength(40);
		expect(theirs.map((g) => g.gameId).sort()).toEqual(
			mine.map((g) => g.gameId).sort(),
		);
		expect((await rows("p2"))[0]).toMatchObject({
			active: true,
			backfillTotal: 40,
		});
	});

	test("link.one-account: a Player has at most one active Linked Account", async () => {
		const deps = testDeps(env.db);
		await linkAccount(env.db, deps.send, "p1", "smallplayer", NOW);
		await linkAccount(env.db, deps.send, "p1", "emptyplayer", after(1000));
		const active = (await rows("p1")).filter((r) => r.active);
		expect(active.map((r) => r.username)).toEqual(["emptyplayer"]);
		await expect(
			env.db
				.insert(linkedAccount)
				.values({ playerId: "p1", username: "rivalplayer", active: true }),
		).rejects.toThrow();
		expect(await meView(env.db, "p1")).toMatchObject({
			account: {
				username: "emptyplayer",
				linkedAt: after(1000).toISOString(),
				lastCheckAt: null,
				backfillState: "running",
			},
			setAside: [
				{ username: "smallplayer", setAsideAt: after(1000).toISOString() },
			],
		});
	});

	test("link.one-account: two links at once for different usernames both succeed, one ends active", async () => {
		const deps = testDeps(env.db);
		const results = await Promise.all([
			linkAccount(env.db, deps.send, "p1", "smallplayer", NOW),
			linkAccount(env.db, deps.send, "p1", "emptyplayer", NOW),
		]);
		expect(results.map((r) => r.kind)).toEqual(["linked", "linked"]);
		const all = await rows("p1");
		expect(all.map((r) => r.username).sort()).toEqual([
			"emptyplayer",
			"smallplayer",
		]);
		expect(all.filter((r) => r.active)).toHaveLength(1);
	});

	test("link.switch-keeps-work: switching sets the old account aside with its Games and stops its imports", async () => {
		await linkAndImport("p1", "smallplayer");
		const before = await games("p1", "smallplayer");
		expect(before).toHaveLength(40);

		const switched = await linkAndImport("p1", "emptyplayer", after(DAY));
		expect(switched.result).toEqual({
			kind: "linked",
			username: "emptyplayer",
			resumed: false,
		});
		const [old] = (await rows("p1")).filter(
			(r) => r.username === "smallplayer",
		);
		expect(old).toMatchObject({
			active: false,
			setAsideAt: after(DAY),
			backfillTotal: 40,
		});
		expect(await games("p1", "smallplayer")).toEqual(before);
		const [fresh] = (await rows("p1")).filter((r) => r.active);
		expect(fresh).toMatchObject({
			username: "emptyplayer",
			backfillState: "done",
			backfillTotal: 0,
		});

		// The set-aside account is not imported any more.
		env.fake.addGame(
			"smallplayer",
			makeGame({
				seed: 5,
				white: "SmallPlayer",
				black: "X",
				endTime: after(DAY + 60_000),
			}),
		);
		const mark = env.fake.requests().length;
		await runChesscomJob(testDeps(env.db, after(2 * DAY)), {
			kind: "check",
			username: "smallplayer",
		});
		expect(env.fake.requests().slice(mark)).toEqual([]);
		expect(await games("p1", "smallplayer")).toHaveLength(40);
	});

	test("link.switch-back: linking an earlier account brings its work back and imports only Games since", async () => {
		await linkAndImport("p1", "smallplayer");
		const kept = await games("p1", "smallplayer");
		const jobsBefore = await env.db.select().from(engineJob);
		await linkAndImport("p1", "emptyplayer", after(DAY));

		const whileAway = makeGame({
			seed: 11,
			white: "SmallPlayer",
			black: "Y",
			endTime: after(3 * DAY),
		});
		env.fake.addGame("smallplayer", whileAway);
		const back = await linkAndImport("p1", "SmallPlayer", after(5 * DAY));

		expect(back.result).toEqual({
			kind: "linked",
			username: "smallplayer",
			resumed: true,
		});
		const accounts = await rows("p1");
		expect(accounts.find((r) => r.active)).toMatchObject({
			username: "smallplayer",
			setAsideAt: null,
			backfillTotal: 40,
			lastCheckAt: after(5 * DAY),
		});
		expect(accounts.find((r) => r.username === "emptyplayer")).toMatchObject({
			active: false,
			setAsideAt: after(5 * DAY),
		});
		const now = await games("p1", "smallplayer");
		expect(now).toHaveLength(41);
		expect(now.filter((g) => g.source === "backfill")).toEqual(kept);
		expect(now.find((g) => g.gameId === whileAway.uuid)?.source).toBe("new");
		// Only the new Game was queued: nothing already imported is analysed twice.
		const jobsAfter = await env.db.select().from(engineJob);
		expect(jobsAfter.length - jobsBefore.length).toBe(1);
		expect(jobsAfter.find((j) => j.target === whileAway.uuid)).toBeDefined();
		// The weekly history is rebuilt from the account now active.
		expect(back.deps.sent).toContainEqual(
			expect.objectContaining({
				queue: "focus-weekly",
				data: { playerId: "p1", backfillDone: true },
			}),
		);
	});

	test("queue.new-games-first: a switch-back after a long time away queues only the last day's Games as new", async () => {
		await linkAndImport("p1", "smallplayer");
		await linkAndImport("p1", "emptyplayer", after(DAY));
		const away = makeGame({
			seed: 12,
			white: "SmallPlayer",
			black: "Y",
			endTime: after(60 * DAY),
		});
		const lastNight = makeGame({
			seed: 13,
			white: "Z",
			black: "SmallPlayer",
			endTime: after(90 * DAY - 3_600_000),
		});
		env.fake.addGame("smallplayer", away);
		env.fake.addGame("smallplayer", lastNight);
		// The Player opens the app to switch back: they are active.
		await env.db
			.update(player)
			.set({ lastSeenAt: after(90 * DAY) })
			.where(eq(player.id, "p1"));
		await linkAndImport("p1", "smallplayer", after(90 * DAY));

		const priority = async (gameId: string) =>
			(
				await env.db
					.select({ priority: engineJob.priority })
					.from(engineJob)
					.where(eq(engineJob.target, gameId))
			)[0]?.priority;
		// Months of catch-up wait their turn with the Backfills, so they do not
		// hold up other active Players' new Games.
		expect(await priority(away.uuid)).toBe(2);
		expect(await priority(lastNight.uuid)).toBe(0);
	});
});
