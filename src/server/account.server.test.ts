import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";

import { deleteAccount, runCleanup } from "#/server/account.server";
import {
	accessRequests,
	authAccount,
	authSession,
	authUser,
	chesscomArchive,
	engineJob,
	game,
	importCheck,
	importCheckGame,
	memberChecks,
	mistake,
	moveEval,
	weaknessWeek,
} from "#/server/db/schema.server";
import { appendSetting } from "#/server/log.server";
import {
	addAnalysedGame,
	addFlag,
	addGame,
	addMistake,
	addPlayer,
	adminUrl,
	freshDb,
	linkGame,
	recordingSend,
	type TestDb,
} from "#/server/player.server.testing";

const SUB = "sub-leaver-7f3a";
const OTHER = "sub-stayer-91c2";
const at = (iso: string) => new Date(iso);

async function addIdentity(t: TestDb, sub: string, userId: string) {
	const now = at("2026-12-01T00:00:00Z");
	await t.db.insert(authUser).values({
		id: userId,
		name: userId,
		email: `${userId}@example.test`,
		createdAt: now,
		updatedAt: now,
	});
	await t.db.insert(authAccount).values({
		id: `acc-${userId}`,
		accountId: sub,
		providerId: "authentik",
		userId,
		createdAt: now,
		updatedAt: now,
	});
	await t.db.insert(authSession).values({
		id: `ses-${userId}`,
		token: `tok-${userId}`,
		expiresAt: at("2027-01-01T00:00:00Z"),
		userId,
		createdAt: now,
		updatedAt: now,
	});
	await t.db.insert(memberChecks).values({
		sub,
		username: userId,
		member: true,
		admin: false,
		source: "token",
		checkedAt: now,
	});
	await t.db.insert(accessRequests).values({
		sub,
		username: userId,
		status: "approved",
	});
}

/** Rows in any public table whose text mentions `needle`. */
async function tablesMentioning(t: TestDb, needle: string): Promise<string[]> {
	const tables = (await t.db.execute(
		sql`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`,
	)) as unknown as { table_name: string }[];
	const hits: string[] = [];
	for (const { table_name } of tables) {
		const [row] = (await t.db.execute(
			sql`select count(*)::int as n from ${sql.identifier(table_name)} r where r::text like ${`%${needle}%`}`,
		)) as unknown as { n: number }[];
		if ((row?.n ?? 0) > 0) hits.push(table_name);
	}
	return hits;
}

describe.skipIf(!adminUrl)("account.server", () => {
	let t: TestDb;
	beforeEach(async () => {
		t = await freshDb("account_test");
	});
	afterEach(() => t.drop());

	test("001 US7.1 access.delete-account: the Player's data is gone, Games nobody else links are gone, a shared Game survives", async () => {
		await addPlayer(t.db, SUB, "leaver", { setAside: ["oldleaver"] });
		await addPlayer(t.db, OTHER, "stayer");
		await addIdentity(t, SUB, "user-leaver");
		await addIdentity(t, OTHER, "user-stayer");

		// A Game the two played against each other: both link it.
		await addAnalysedGame(t.db, SUB, "leaver", {
			id: "shared",
			endTime: at("2026-12-01T10:00:00Z"),
			opponent: "stayer",
			mistakes: [{ loss: 20, area: "opening" }],
		});
		await linkGame(t.db, OTHER, "shared", "stayer", "black");
		await addFlag(t.db, "shared", "black");
		await addMistake(t.db, {
			gameId: "shared",
			ply: 21,
			colour: "black",
			loss: 30,
			area: "endgame",
		});
		// Games only the leaver links, on the active and a set-aside account.
		await addAnalysedGame(t.db, SUB, "leaver", {
			id: "mine",
			endTime: at("2026-12-02T10:00:00Z"),
			mistakes: [{ loss: 15, area: "rushed" }],
		});
		await addAnalysedGame(t.db, SUB, "oldleaver", {
			id: "old",
			endTime: at("2026-11-02T10:00:00Z"),
			mistakes: [{ loss: 15, area: "rushed" }],
		});
		await t.db.insert(moveEval).values({
			gameId: "mine",
			ply: 10,
			uci: "g1f3",
			cp: 0,
			mate: null,
			nodes: 100000,
		});
		await t.db.insert(engineJob).values([
			{
				kind: "game",
				target: "mine",
				playerId: SUB,
				priority: 2,
				status: "done",
			},
			{ kind: "moves", target: "mine:10", playerId: null, priority: 3 },
			// A Combination check of a Mistake of the Game: it goes with the Game.
			{ kind: "combination", target: "mine:10", playerId: null, priority: 5 },
			{
				kind: "game",
				target: "shared",
				playerId: OTHER,
				priority: 2,
				status: "done",
			},
		]);
		await appendSetting(t.db, SUB, {
			id: "00000000-0000-4000-8000-000000000001",
			deviceId: "phone",
			key: "target_rating.blitz",
			value: 2000,
			madeAt: at("2026-12-01T00:00:00Z"),
		});
		await t.db.insert(weaknessWeek).values({
			playerId: SUB,
			weekStart: "2026-12-28",
			candidate: "opening",
			cost: 1,
			games: 1,
			thresholds: {
				rushedS: { blitz: 5, rapid: 10 },
				timeTroubleShare: 0.1,
				winningLine: 80,
			},
			picked: true,
		});

		// The Import Checks of the leaver's usernames (005), one with its new Game.
		const checks = await t.db
			.insert(importCheck)
			.values([
				{
					username: "leaver",
					startedBy: "player",
					startedAt: at("2026-12-02T10:05:00Z"),
				},
				{
					username: "oldleaver",
					startedBy: "app",
					startedAt: at("2026-11-02T10:05:00Z"),
				},
			])
			.returning({ id: importCheck.id });
		await t.db
			.insert(importCheckGame)
			.values({ checkId: checks[0]?.id ?? "", gameId: "mine" });

		const { send, sent } = recordingSend();
		await deleteAccount(t.db, send, SUB);
		expect(sent).toEqual([{ queue: "cleanup", data: { playerId: SUB } }]);
		const deps = { db: t.db, send, now: () => at("2026-12-28T00:00:00Z") };
		await runCleanup(deps, { playerId: SUB });
		// Idempotent: a second run (or the daily sweep) changes nothing.
		await runCleanup(deps, { playerId: SUB });

		expect(await tablesMentioning(t, SUB)).toEqual([]);
		expect(await tablesMentioning(t, "user-leaver")).toEqual([]);
		expect(await tablesMentioning(t, "oldleaver")).toEqual([]);
		expect(
			(await t.db.select({ id: game.id }).from(game)).map((g) => g.id),
		).toEqual(["shared"]);
		// The shared Game keeps its Analysis for the other Player.
		expect(
			(await t.db.select().from(mistake))
				.map((m) => [m.gameId, m.colour])
				.sort(),
		).toEqual([
			["shared", "black"],
			["shared", "white"],
		]);
		expect(await t.db.select().from(moveEval)).toEqual([]);
		expect((await t.db.select().from(engineJob)).map((j) => j.target)).toEqual([
			"shared",
		]);
		// The other Player's identity is untouched.
		expect(await tablesMentioning(t, OTHER)).toEqual(
			expect.arrayContaining([
				"player",
				"linked_account",
				"player_game",
				"auth_account",
				"member_checks",
				"access_requests",
			]),
		);
		expect(
			(await t.db.select().from(authSession)).map((s) => s.userId),
		).toEqual(["user-stayer"]);
	});

	test("access.delete-account: the leaver's queued jobs for a shared Game pass to a Player who links it", async () => {
		await addPlayer(t.db, SUB, "hikaru");
		await addPlayer(t.db, OTHER, "hikaru");
		for (const id of ["both", "leaver-only"]) {
			await addGame(t.db, {
				id,
				white: "hikaru",
				black: "rival",
				endTime: at("2026-12-01T10:00:00Z"),
			});
			await linkGame(t.db, SUB, id, "hikaru", "white");
		}
		await linkGame(t.db, OTHER, "both", "hikaru", "white");
		await t.db.insert(engineJob).values([
			{ kind: "game", target: "both", playerId: SUB, priority: 2 },
			{ kind: "moves", target: "both:7", playerId: SUB, priority: 3 },
			{ kind: "game", target: "leaver-only", playerId: SUB, priority: 2 },
		]);

		await deleteAccount(t.db, recordingSend().send, SUB);

		const owners = Object.fromEntries(
			(await t.db.select().from(engineJob)).map((j) => [j.target, j.playerId]),
		);
		expect(owners).toEqual({
			both: OTHER,
			"both:7": OTHER,
			"leaver-only": null,
		});
	});

	test("runCleanup is safe as a daily sweep: Games someone links stay", async () => {
		await addPlayer(t.db, OTHER, "stayer");
		await addAnalysedGame(t.db, OTHER, "stayer", {
			id: "kept",
			endTime: at("2026-12-01T10:00:00Z"),
		});
		await runCleanup(
			{ db: t.db, send: recordingSend().send, now: () => new Date() },
			{ playerId: "nobody" },
		);
		expect(
			(await t.db.select({ id: game.id }).from(game)).map((g) => g.id),
		).toEqual(["kept"]);
	});

	test("runCleanup drops a linked username's Import Checks older than 7 days but its latest", async () => {
		await addPlayer(t.db, OTHER, "stayer");
		await addPlayer(t.db, SUB, "quiet");
		await t.db.insert(importCheck).values([
			{
				username: "stayer",
				startedBy: "app",
				startedAt: at("2026-12-01T10:00:00Z"),
			},
			{
				username: "stayer",
				startedBy: "app",
				startedAt: at("2026-12-20T10:00:00Z"),
			},
			{
				username: "stayer",
				startedBy: "player",
				startedAt: at("2026-12-27T10:00:00Z"),
			},
			{
				username: "quiet",
				startedBy: "app",
				startedAt: at("2026-11-01T10:00:00Z"),
			},
		]);
		await runCleanup(
			{
				db: t.db,
				send: recordingSend().send,
				now: () => at("2026-12-28T00:00:00Z"),
			},
			{},
		);
		expect(
			(await t.db.select().from(importCheck))
				.map((c) => `${c.username} ${c.startedAt.toISOString()}`)
				.sort(),
		).toEqual([
			"quiet 2026-11-01T10:00:00.000Z",
			"stayer 2026-12-27T10:00:00.000Z",
		]);
	});

	test("access.delete-account: a linked username's stored months stay whole, others go", async () => {
		await addPlayer(t.db, OTHER, "stayer");
		// Past the Backfill's 300: stored with its month, linked to nobody.
		await addGame(t.db, {
			id: "cached",
			white: "stayer",
			black: "rival",
			endTime: at("2026-09-01T10:00:00Z"),
		});
		await addGame(t.db, {
			id: "orphan",
			white: "gone",
			black: "rival",
			endTime: at("2026-09-01T11:00:00Z"),
		});
		await t.db.insert(chesscomArchive).values([
			{ username: "stayer", month: "2026/09", etag: "a", complete: true },
			{ username: "gone", month: "2026/09", etag: "b", complete: true },
		]);
		await runCleanup(
			{ db: t.db, send: recordingSend().send, now: () => new Date() },
			{},
		);
		expect(
			(await t.db.select({ id: game.id }).from(game)).map((g) => g.id),
		).toEqual(["cached"]);
		expect(
			(await t.db.select().from(chesscomArchive)).map((a) => a.username),
		).toEqual(["stayer"]);
	});
});
