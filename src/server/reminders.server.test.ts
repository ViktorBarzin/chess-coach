/**
 * The `reminders` job against a real database and a fake push service
 * (spec 002 US5, `reminder.*`). Each test runs the job at fixed instants.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { eq } from "drizzle-orm";

import { mistakeDrillId } from "#/domain/drill-id";
import type { AnswerPayload } from "#/domain/training-types";
import { queryKeys } from "#/lib/query-keys";
import { drill, logEntry, pushSubscription } from "#/server/db/schema.server";
import { appendSetting, currentSettings } from "#/server/log.server";
import {
	addAnalysedGame,
	addPlayer,
	adminUrl,
	freshDb,
	recordingSend,
	type TestDb,
} from "#/server/player.server.testing";
import type { PushSender, PushTarget } from "#/server/push.server";
import { realtime } from "#/server/realtime.server";
import {
	reminderDue,
	runRemindersWith,
	subscribeReminders,
	unsubscribeReminders,
} from "#/server/reminders.server";

let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
const SETUP = new Date("2026-12-01T08:00:00Z");

class FakePush implements PushSender {
	sent: { endpoint: string; payload: unknown }[] = [];
	status = new Map<string, number>();
	async send(sub: PushTarget, payload: string) {
		this.sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
		return { status: this.status.get(sub.endpoint) ?? 201 };
	}
}

/**
 * A Player in `zone` with three new Mistake Drills from yesterday's Game,
 * reminders on at `time`, and one device subscribed per endpoint.
 */
async function player(
	t: TestDb,
	id: string,
	zone: string,
	time: string,
	endpoints = [`https://push.example.test/${id}`],
): Promise<{ drillIds: string[] }> {
	await addPlayer(t.db, id, `${id}-user`);
	const gameId = `${id}-g1`;
	await addAnalysedGame(t.db, id, `${id}-user`, {
		id: gameId,
		endTime: new Date("2026-11-30T12:00:00Z"),
		mistakes: [
			{ loss: 20, area: "middlegame" },
			{ loss: 20, area: "middlegame" },
			{ loss: 20, area: "middlegame" },
		],
	});
	const drillIds = [10, 12, 14].map((ply) => mistakeDrillId(gameId, ply));
	await t.db.insert(drill).values(
		[10, 12, 14].map((ply, i) => ({
			playerId: id,
			id: drillIds[i] as string,
			kind: "mistake" as const,
			source: { kind: "mistake" as const, gameId, ply },
			area: "middlegame" as const,
			phase: "middlegame" as const,
			addedAt: new Date("2026-11-30T13:00:00Z"),
		})),
	);
	await appendSetting(t.db, id, {
		id: uuid(),
		key: "time_zone",
		value: zone,
		madeAt: SETUP,
		deviceId: "phone",
	});
	for (const endpoint of endpoints)
		await subscribeReminders(t.db, id, {
			endpoint,
			keys: { p256dh: "BKey", auth: "auth" },
			time,
			id: uuid(),
			madeAt: SETUP,
			deviceId: "phone",
		});
	return { drillIds };
}

async function answer(t: TestDb, playerId: string, drillId: string, at: Date) {
	const payload: AnswerPayload = {
		drillId,
		moves: ["g1f3"],
		ms: 8000,
		solved: true,
		grade: "good",
		rule: "none",
	};
	await t.db.insert(logEntry).values({
		id: uuid(),
		playerId,
		kind: "answer",
		madeAt: at,
		deviceId: "phone",
		payload,
	});
}

async function runAt(t: TestDb, push: FakePush, iso: string) {
	const { send } = recordingSend();
	await runRemindersWith({ db: t.db, send, now: () => new Date(iso) }, push);
}

describe("reminderDue", () => {
	test("inside [time, time + 5 min) of the local clock, by local date", () => {
		// 19:00 in Sofia (UTC+2 in winter) is 17:00Z.
		expect(
			reminderDue(new Date("2026-12-28T16:59:59Z"), "Europe/Sofia", "19:00"),
		).toBeNull();
		expect(
			reminderDue(new Date("2026-12-28T17:00:00Z"), "Europe/Sofia", "19:00"),
		).toEqual({ day: "2026-12-28", delaySeconds: 0 });
		expect(
			reminderDue(new Date("2026-12-28T17:04:59Z"), "Europe/Sofia", "19:00"),
		).toEqual({ day: "2026-12-28", delaySeconds: 299 });
		expect(
			reminderDue(new Date("2026-12-28T17:05:00Z"), "Europe/Sofia", "19:00"),
		).toBeNull();
	});

	test("a window across midnight belongs to the day it started", () => {
		// 00:02 on the 29th in New York, reminder at 23:59.
		expect(
			reminderDue(
				new Date("2026-12-29T05:02:00Z"),
				"America/New_York",
				"23:59",
			),
		).toEqual({ day: "2026-12-28", delaySeconds: 180 });
	});
});

describe.skipIf(!adminUrl)("reminders job", () => {
	let t: TestDb;
	beforeEach(async () => {
		t = await freshDb("reminders");
	});
	afterEach(async () => {
		await t.drop();
	});

	test("002 US5.1 reminder.daily: one reminder a day within 5 minutes of 19:00 in the Player's time zone, counting due Drills", async () => {
		await player(t, "sofia", "Europe/Sofia", "19:00");
		await player(t, "ny", "America/New_York", "19:00");
		const push = new FakePush();

		await runAt(t, push, "2026-12-28T16:59:00Z"); // 18:59 Sofia
		expect(push.sent).toEqual([]);

		await runAt(t, push, "2026-12-28T17:02:00Z"); // 19:02 Sofia, 12:02 NY
		expect(push.sent).toEqual([
			{
				endpoint: "https://push.example.test/sofia",
				payload: {
					title: "chess-coach",
					body: "3 Drills due",
					url: "/session",
				},
			},
		]);

		await runAt(t, push, "2026-12-28T17:03:00Z"); // same day: nothing more
		await runAt(t, push, "2026-12-28T17:10:00Z"); // past the window
		expect(push.sent).toHaveLength(1);

		await runAt(t, push, "2026-12-29T00:04:00Z"); // 19:04 NY, 02:04 Sofia
		await runAt(t, push, "2026-12-29T00:04:30Z");
		expect(push.sent.map((s) => s.endpoint)).toEqual([
			"https://push.example.test/sofia",
			"https://push.example.test/ny",
		]);
		expect(push.sent[1]?.payload).toEqual({
			title: "chess-coach",
			body: "3 Drills due",
			url: "/session",
		});

		await runAt(t, push, "2026-12-29T17:00:00Z"); // the next day in Sofia
		expect(push.sent.map((s) => s.endpoint)).toEqual([
			"https://push.example.test/sofia",
			"https://push.example.test/ny",
			"https://push.example.test/sofia",
		]);
	});

	test("002 US5.2 reminder.skip-done: no reminder once today's Session is finished", async () => {
		const { drillIds } = await player(t, "done", "Europe/Sofia", "19:00");
		for (const id of drillIds)
			await answer(t, "done", id, new Date("2026-12-28T09:00:00Z"));
		// A Player who has not trained yet, in the same runs, still gets one.
		await player(t, "open", "Europe/Sofia", "19:00");
		const push = new FakePush();
		await runAt(t, push, "2026-12-28T17:00:30Z");
		await runAt(t, push, "2026-12-28T17:04:00Z");
		expect(push.sent.map((s) => s.endpoint)).toEqual([
			"https://push.example.test/open",
		]);
	});

	test("reminder.opt-in: reminders are off until the Player turns them on with a time", async () => {
		await player(t, "quiet", "Europe/Sofia", "19:00", []);
		expect((await currentSettings(t.db, "quiet")).reminderTime).toBeNull();
		const push = new FakePush();
		for (const iso of [
			"2026-12-28T06:31:00Z",
			"2026-12-28T17:01:00Z",
			"2026-12-28T21:59:00Z",
		])
			await runAt(t, push, iso);
		expect(push.sent).toEqual([]);

		await subscribeReminders(t.db, "quiet", {
			endpoint: "https://push.example.test/quiet",
			keys: { p256dh: "BKey", auth: "auth" },
			time: "08:30",
			id: uuid(),
			madeAt: new Date("2026-12-28T22:00:00Z"),
			deviceId: "phone",
		});
		expect((await currentSettings(t.db, "quiet")).reminderTime).toBe("08:30");
		await runAt(t, push, "2026-12-29T06:31:00Z"); // 08:31 Sofia
		expect(push.sent.map((s) => s.endpoint)).toEqual([
			"https://push.example.test/quiet",
		]);
	});

	test("002 US5.4 reminder.off: none after turning reminders off", async () => {
		await player(t, "off", "Europe/Sofia", "19:00");
		await unsubscribeReminders(t.db, "off", {
			endpoint: "https://push.example.test/off",
			id: uuid(),
			madeAt: new Date("2026-12-28T10:00:00Z"),
			deviceId: "phone",
		});
		const push = new FakePush();
		await runAt(t, push, "2026-12-28T17:01:00Z");
		expect(push.sent).toEqual([]);
		expect((await currentSettings(t.db, "off")).reminderTime).toBeNull();
		expect(
			await t.db
				.select()
				.from(pushSubscription)
				.where(eq(pushSubscription.playerId, "off")),
		).toEqual([]);
	});

	test("002 US5.4 reminder.off: a 410 drops that subscription, and the last one turns reminders off", async () => {
		const phone = "https://push.example.test/two-phone";
		const laptop = "https://push.example.test/two-laptop";
		await player(t, "two", "Europe/Sofia", "19:00", [phone, laptop]);
		const push = new FakePush();
		push.status.set(phone, 410);
		await runAt(t, push, "2026-12-28T17:01:00Z");
		expect(push.sent.map((s) => s.endpoint).sort()).toEqual([laptop, phone]);
		const left = await t.db
			.select({ endpoint: pushSubscription.endpoint })
			.from(pushSubscription)
			.where(eq(pushSubscription.playerId, "two"));
		expect(left).toEqual([{ endpoint: laptop }]);
		expect((await currentSettings(t.db, "two")).reminderTime).toBe("19:00");

		push.status.set(laptop, 404);
		const publish = spyOn(realtime, "publishInTx");
		try {
			await runAt(t, push, "2026-12-29T17:01:00Z");
			// An open settings page refetches and shows reminders off.
			expect(
				publish.mock.calls.some(
					([, to, e]) =>
						to === "two" &&
						e.type === "invalidate" &&
						e.keys.includes(queryKeys.reminders),
				),
			).toBe(true);
		} finally {
			publish.mockRestore();
		}
		expect(
			await t.db
				.select()
				.from(pushSubscription)
				.where(eq(pushSubscription.playerId, "two")),
		).toEqual([]);
		expect((await currentSettings(t.db, "two")).reminderTime).toBeNull();
	});
});
