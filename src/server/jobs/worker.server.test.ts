import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { PgBoss } from "pg-boss";

import { linkedAccount } from "#/server/db/schema.server";
import { runDerive } from "#/server/derive.server";

import type { JobPayloads } from "./queues.server";
import { bossSender } from "./send.server";
import {
	openTestDb,
	recordingDeps,
	seedPlayer,
	type TestDb,
	testDatabaseUrl,
} from "./testing.server";
import {
	bossOptions,
	type Handlers,
	SCHEDULES,
	startWorker,
} from "./worker.server";

describe.skipIf(!testDatabaseUrl)("jobs worker", () => {
	let t: TestDb;
	let boss: PgBoss;
	const ran: { queue: string; data: unknown }[] = [];

	beforeAll(async () => {
		t = await openTestDb("cc_worker");
		boss = new PgBoss(bossOptions({ url: t.database.url, passwordFile: null }));
		await boss.start();
		const record =
			(queue: string) =>
			async (_deps: unknown, data?: unknown): Promise<void> => {
				ran.push({ queue, data });
			};
		const handlers: Handlers = {
			chesscom: record("chesscom"),
			derive: record("derive"),
			"focus-weekly": record("focus-weekly"),
			cleanup: record("cleanup"),
			"puzzles-import": record("puzzles-import"),
			reminders: record("reminders"),
			"repertoire-build": record("repertoire-build"),
			explorer: record("explorer"),
			"chesscom-schedule": record("chesscom-schedule"),
		};
		await startWorker(boss, recordingDeps(t.db), handlers);
	});
	afterAll(async () => {
		await boss?.stop({ graceful: false });
		await t?.database.drop();
	});

	test("import.serial-requests: a sent chesscom check reaches its handler once per username", async () => {
		const send = bossSender(boss);
		const data: JobPayloads["chesscom"] = { kind: "check", username: "Hikaru" };
		await send("chesscom", data);
		await send("chesscom", data);
		const deadline = Date.now() + 10_000;
		while (!ran.some((r) => r.queue === "chesscom") && Date.now() < deadline)
			await Bun.sleep(100);
		await Bun.sleep(500);
		expect(ran.filter((r) => r.queue === "chesscom")).toHaveLength(1);
		const queue = await boss.getQueue("chesscom");
		expect(queue?.policy).toBe("stately");
	});

	test("queue.survives-restart: every schedule is set, derive swept each 30 s", async () => {
		const schedules = await boss.getSchedules();
		expect(schedules.map((s) => [s.name, s.cron]).sort()).toEqual(
			SCHEDULES.map((s) => [s.queue, s.cron]).sort(),
		);
	});

	test("003 repertoire.ready-after-backfill: the sweep's build blocks no other build of the Player", async () => {
		const { playerId } = await seedPlayer(t.db);
		await t.db
			.update(linkedAccount)
			.set({ backfillState: "done" })
			.where(eq(linkedAccount.playerId, playerId));
		const send = bossSender(boss);
		// The derive sweep finds no Repertoire yet (the first build is still
		// running) and queues its own build.
		await runDerive({ db: t.db, now: () => new Date(), send });
		// An explorer answer then asks for the Player's build.
		await send(
			"repertoire-build",
			{ playerId, reason: "needs" },
			{
				singletonKey: `repertoire:${playerId}`,
				startAfter: new Date(Date.now() + 60_000),
			},
		);
		const rows = (await t.db.execute(sql`
			select data->>'reason' as reason from pgboss.job
			where name = 'repertoire-build' and data->>'playerId' = ${playerId}
			order by reason
		`)) as unknown as { reason: string }[];
		expect(rows.map((r) => r.reason)).toEqual(["needs", "sweep"]);
	});

	test("003 repertoire.built-after-backfill: the sweep's first build starts now, and at most once a day", async () => {
		const { playerId } = await seedPlayer(t.db);
		await t.db
			.update(linkedAccount)
			.set({ backfillState: "done" })
			.where(eq(linkedAccount.playerId, playerId));
		const send = bossSender(boss);
		// What the sweep before this fix left behind: a build a day away under
		// its old key. It must not hold back the build that starts now.
		await send(
			"repertoire-build",
			{ playerId, reason: "sweep" },
			{
				singletonKey: `repertoire-sweep:${playerId}`,
				startAfter: new Date(Date.now() + 24 * 60 * 60 * 1000),
			},
		);
		const deps = { db: t.db, now: () => new Date(), send };
		await runDerive(deps);
		// Let the worker finish the first build, so a stately queue alone
		// would take the second sweep's send.
		const deadline = Date.now() + 10_000;
		while (Date.now() < deadline) {
			const [open] = (await t.db.execute(sql`
				select count(*)::int as n from pgboss.job
				where name = 'repertoire-build' and data->>'playerId' = ${playerId}
					and state in ('created', 'retry', 'active') and start_after <= now()
			`)) as unknown as { n: number }[];
			if (open?.n === 0) break;
			await Bun.sleep(100);
		}
		await runDerive(deps);
		const rows = (await t.db.execute(sql`
			select start_after <= now() as startable from pgboss.job
			where name = 'repertoire-build' and data->>'playerId' = ${playerId}
			order by start_after
		`)) as unknown as { startable: boolean }[];
		expect(rows.map((r) => r.startable)).toEqual([true, false]);
	});
});
