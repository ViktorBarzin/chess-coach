import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { PgBoss } from "pg-boss";

import type { JobPayloads } from "./queues.server";
import { bossSender } from "./send.server";
import {
	openTestDb,
	recordingDeps,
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
});
