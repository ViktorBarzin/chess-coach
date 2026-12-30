import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";

import { app } from "#/app.config";
import {
	analysis,
	importCheck,
	importCheckGame,
	importCheckPush,
	pushSubscription,
} from "#/server/db/schema.server";

import { runDerive } from "./derive.server";
import { runGamePushes } from "./game-push.server";
import {
	linkGame,
	openTestDb,
	recordingDeps,
	seedGame,
	seedPlayer,
	type TestDb,
	testDatabaseUrl,
} from "./jobs/testing.server";
import { appendSetting, currentSettings } from "./log.server";
import { addMistake } from "./player.server.testing";
import type { PushSender, PushTarget } from "./push.server";

const NOW = new Date("2026-12-30T12:00:00Z");

/** A PushSender that keeps what it was asked to send and answers `status`. */
function fakeSender(status: (endpoint: string) => number = () => 201) {
	const sent: { endpoint: string; payload: Record<string, unknown> }[] = [];
	const sender: PushSender = {
		async send(sub: PushTarget, payload: string) {
			sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
			return { status: status(sub.endpoint) };
		},
	};
	return { sender, sent };
}

describe.skipIf(!testDatabaseUrl)("Game notifications", () => {
	let t: TestDb;
	beforeEach(async () => {
		t = await openTestDb("cc_game_push");
	});
	afterEach(async () => {
		await t?.database.drop();
	});

	const deps = () => recordingDeps(t.db, () => NOW);

	async function subscribed(endpoints = ["https://push.example.test/a"]) {
		const p = await seedPlayer(t.db);
		for (const endpoint of endpoints)
			await t.db
				.insert(pushSubscription)
				.values({ endpoint, playerId: p.playerId, p256dh: "k", auth: "a" });
		return p;
	}

	/** A Game the Player played White in, with its Analysis in `state`. */
	async function newGame(
		p: { playerId: string; username: string },
		state: "queued" | "running" | "derived" | "failed",
		mistakes = 0,
	) {
		const gameId = await seedGame(t.db, { white: p.username, black: "opp" });
		await linkGame(t.db, { ...p, gameId, colour: "white", source: "new" });
		await t.db.insert(analysis).values({
			gameId,
			state: state === "derived" ? "done" : state,
			derivedAt: state === "derived" || state === "failed" ? NOW : null,
			budget: state === "derived" ? "deep" : null,
		});
		for (let i = 0; i < mistakes; i++)
			await addMistake(t.db, {
				gameId,
				ply: 2 * i,
				colour: "white",
				loss: 20,
				area: "middlegame",
			});
		// The opponent's Mistakes are not the Player's.
		await addMistake(t.db, {
			gameId,
			ply: 41,
			colour: "black",
			loss: 30,
			area: "middlegame",
		});
		return gameId;
	}

	async function check(username: string, gameIds: string[], finishedAt = NOW) {
		const [row] = await t.db
			.insert(importCheck)
			.values({
				username,
				startedBy: "player",
				startedAt: new Date(finishedAt.getTime() - 5000),
				finishedAt,
			})
			.returning({ id: importCheck.id });
		const checkId = row?.id ?? "";
		if (gameIds.length > 0)
			await t.db
				.insert(importCheckGame)
				.values(gameIds.map((gameId) => ({ checkId, gameId })));
		return checkId;
	}

	async function derive(gameId: string) {
		await t.db
			.update(analysis)
			.set({ state: "done", derivedAt: NOW, budget: "deep" })
			.where(eq(analysis.gameId, gameId));
	}

	test("005 US5.1 push.after-check: one notification once every new Game of the check is Analysed, counting the Player's Mistakes", async () => {
		const p = await subscribed([
			"https://push.example.test/phone",
			"https://push.example.test/laptop",
		]);
		const first = await newGame(p, "derived", 2);
		const second = await newGame(p, "running");
		await check(p.username, [first, second]);
		const { sender, sent } = fakeSender();

		expect(await runGamePushes(deps(), sender)).toBe(0);
		await t.db
			.update(analysis)
			.set({ state: "done" })
			.where(eq(analysis.gameId, second));
		// Analysed but not yet derived: its Mistakes are not known.
		expect(await runGamePushes(deps(), sender)).toBe(0);

		await derive(second);
		await addMistake(t.db, {
			gameId: second,
			ply: 10,
			colour: "white",
			loss: 15,
			area: "middlegame",
		});
		expect(await runGamePushes(deps(), sender)).toBe(1);
		const payload = {
			kind: "games",
			title: app.displayName,
			body: "2 Games analysed: 3 Mistakes",
			url: "/",
		};
		expect(sent).toEqual([
			{ endpoint: "https://push.example.test/phone", payload },
			{ endpoint: "https://push.example.test/laptop", payload },
		]);
	});

	test("005 US5.2 push.opens: one Game opens its Game Report, several the list", async () => {
		const p = await subscribed();
		const one = await newGame(p, "derived", 1);
		await check(p.username, [one]);
		const clean = await newGame(p, "derived", 0);
		await check(p.username, [clean], new Date(NOW.getTime() + 1000));
		const { sender, sent } = fakeSender();
		expect(await runGamePushes(deps(), sender)).toBe(2);
		expect(sent.map((s) => s.payload)).toEqual([
			{
				kind: "games",
				title: app.displayName,
				body: "1 Game analysed: 1 Mistake",
				url: `/games/${one}`,
			},
			{
				kind: "games",
				title: app.displayName,
				body: "1 Game analysed: no Mistakes",
				url: `/games/${clean}`,
			},
		]);
	});

	test("005 US5.3 push.new-games-only: a check with no new Games, or one long finished, sends nothing", async () => {
		const p = await subscribed();
		// Its Games were all old or Backfill Games: none was listed.
		await check(p.username, []);
		const old = await newGame(p, "derived", 1);
		await check(p.username, [old], new Date(NOW.getTime() - 3 * 86_400_000));
		const { sender, sent } = fakeSender();
		expect(await runGamePushes(deps(), sender)).toBe(0);
		expect(sent).toEqual([]);
	});

	test("005 US5.4 push.switch: Game notifications off sends none and leaves reminders on", async () => {
		const p = await subscribed();
		await appendSetting(t.db, p.playerId, {
			id: crypto.randomUUID(),
			key: "reminder_time",
			value: "19:00",
			madeAt: NOW,
			deviceId: "d",
		});
		await appendSetting(t.db, p.playerId, {
			id: crypto.randomUUID(),
			key: "game_notifications",
			value: "off",
			madeAt: NOW,
			deviceId: "d",
		});
		await check(p.username, [await newGame(p, "derived", 1)]);
		const { sender, sent } = fakeSender();
		expect(await runGamePushes(deps(), sender)).toBe(0);
		expect(sent).toEqual([]);
		const settings = await currentSettings(t.db, p.playerId);
		expect(settings).toMatchObject({
			gameNotifications: false,
			reminderTime: "19:00",
		});
		expect(
			await t.db
				.select()
				.from(pushSubscription)
				.where(eq(pushSubscription.playerId, p.playerId)),
		).toHaveLength(1);
	});

	test("005 push.default-on: a subscribed Player who never chose gets them; one with no subscription is skipped", async () => {
		const p = await subscribed();
		expect((await currentSettings(t.db, p.playerId)).gameNotifications).toBe(
			true,
		);
		const none = await seedPlayer(t.db);
		await check(none.username, [await newGame(none, "derived", 1)]);
		await check(p.username, [await newGame(p, "derived", 1)]);
		const { sender, sent } = fakeSender();
		expect(await runGamePushes(deps(), sender)).toBe(1);
		expect(sent.map((s) => s.endpoint)).toEqual([
			"https://push.example.test/a",
		]);
	});

	test("005 push.once: a check sends at most once per Player, across runs and runs at the same time", async () => {
		const p = await subscribed();
		await check(p.username, [await newGame(p, "derived", 1)]);
		const { sender, sent } = fakeSender();
		const [a, b] = await Promise.all([
			runGamePushes(deps(), sender),
			runGamePushes(deps(), sender),
		]);
		expect((a ?? 0) + (b ?? 0)).toBe(1);
		// A restarted pod runs again over the same rows.
		expect(await runGamePushes(deps(), sender)).toBe(0);
		expect(sent).toHaveLength(1);
		expect(await t.db.select().from(importCheckPush)).toHaveLength(1);
		// Without a way to send (no VAPID keys) nothing is marked.
		const q = await subscribed(["https://push.example.test/q"]);
		await check(q.username, [await newGame(q, "derived", 1)]);
		expect(await runGamePushes(deps(), null)).toBe(0);
		expect(await t.db.select().from(importCheckPush)).toHaveLength(1);
	});

	test("005 push.after-check: a failed Game waits for none and counts in neither number", async () => {
		const p = await subscribed();
		const ok = await newGame(p, "derived", 2);
		const bad = await newGame(p, "failed", 0);
		await check(p.username, [ok, bad]);
		const { sender, sent } = fakeSender();
		expect(await runGamePushes(deps(), sender)).toBe(1);
		expect(sent[0]?.payload).toMatchObject({
			body: "1 Game analysed: 2 Mistakes",
			url: `/games/${ok}`,
		});
		// A check whose Games all failed sends nothing.
		await check(p.username, [await newGame(p, "failed", 0)]);
		expect(await runGamePushes(deps(), sender)).toBe(0);
	});

	test("005 push.after-check: a subscription the push service calls gone is dropped", async () => {
		const p = await subscribed([
			"https://push.example.test/live",
			"https://push.example.test/dead",
		]);
		await check(p.username, [await newGame(p, "derived", 1)]);
		const { sender } = fakeSender((endpoint) =>
			endpoint.endsWith("dead") ? 410 : 201,
		);
		expect(await runGamePushes(deps(), sender)).toBe(1);
		const left = await t.db
			.select({ endpoint: pushSubscription.endpoint })
			.from(pushSubscription);
		expect(left.map((r) => r.endpoint)).toEqual([
			"https://push.example.test/live",
		]);
	});

	test("005 outcome.one-push-per-check: derive sends through the push recorder the e2e stack uses", async () => {
		const dir = mkdtempSync(join(tmpdir(), "cc-push-"));
		const file = join(dir, "pushes.jsonl");
		const before = process.env.PUSH_RECORD_FILE;
		process.env.PUSH_RECORD_FILE = file;
		try {
			const p = await subscribed();
			const ids = [
				await newGame(p, "derived", 1),
				await newGame(p, "derived", 0),
				await newGame(p, "running"),
			];
			await check(p.username, ids);
			await runDerive(deps());
			expect(() => readFileSync(file, "utf8")).toThrow();
			await derive(ids[2] as string);
			await runDerive(deps());
			await runDerive(deps());
			const lines = readFileSync(file, "utf8").trim().split("\n");
			expect(lines.map((l) => JSON.parse(l))).toEqual([
				{
					endpoint: "https://push.example.test/a",
					payload: {
						kind: "games",
						title: app.displayName,
						body: "3 Games analysed: 1 Mistake",
						url: "/",
					},
					at: expect.any(String),
				},
			]);
		} finally {
			if (before === undefined) delete process.env.PUSH_RECORD_FILE;
			else process.env.PUSH_RECORD_FILE = before;
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
