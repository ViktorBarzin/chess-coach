import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { and, asc, eq, sql } from "drizzle-orm";

import { mistakeDrillId, openingDrillId } from "#/domain/drill-id";
import { START_KEY } from "#/domain/position-key";
import { OPENING_SECONDS_PER_MOVE } from "#/domain/training-types";
import { queryKeys } from "#/lib/query-keys";
import {
	drill,
	linkedAccount,
	logEntry,
	mistake,
	playerGame,
} from "#/server/db/schema.server";
import { realtime } from "#/server/realtime.server";

import { drain } from "../../scripts/fake-engine";
import { AnswerRefused, appendAnswer } from "./answers.server";
import { runDerive } from "./derive.server";
import {
	addMistakeDrills,
	mistakeDrillViews,
	retireGoneDrills,
	trainingView,
} from "./drills.server";
import { answerEntry, entryId } from "./drills.server.testing";
import { enqueueGameAnalysis } from "./engine-queue.server";
import {
	linkGame,
	openTestDb,
	recordingDeps,
	seedGame,
	seedPlayer,
	type TestDb,
	testDatabaseUrl,
} from "./jobs/testing.server";
import { addAnalysedGame, addMistake } from "./player.server.testing";
import { appendRepertoireEdit, buildForPlayer } from "./repertoire.server";

const NOW = new Date("2026-12-28T12:00:00Z");

describe.skipIf(!testDatabaseUrl)("drills.server", () => {
	let t: TestDb;
	beforeEach(async () => {
		t = await openTestDb("cc_drills");
	});
	afterEach(async () => {
		await t?.database.drop();
	});

	const engine = () => drain(t.database.client);
	const derive = () => runDerive(recordingDeps(t.db, () => NOW));

	async function drillsOf(playerId: string) {
		return t.db
			.select()
			.from(drill)
			.where(eq(drill.playerId, playerId))
			.orderBy(asc(drill.id));
	}

	async function readyIds(gameId: string) {
		const rows = await t.db
			.select({ ply: mistake.ply })
			.from(mistake)
			.where(and(eq(mistake.gameId, gameId), eq(mistake.ready, true)));
		return rows.map((r) => mistakeDrillId(gameId, r.ply)).sort();
	}

	/** A Player with one analysed Game (White) holding two ready Mistakes, as Drills. */
	async function playerWithDrills(username = "alice") {
		const p = await seedPlayer(t.db, { username });
		await addAnalysedGame(t.db, p.playerId, username, {
			id: `${username}-g1`,
			endTime: new Date("2026-12-20T12:00:00Z"),
			mistakes: [
				{ loss: 20, area: "middlegame" },
				{ loss: 30, area: "endgame" },
			],
		});
		await addMistakeDrills(t.db, `${username}-g1`, NOW);
		return { ...p, gameId: `${username}-g1` };
	}

	test("drill.from-mistake: each ready Mistake becomes one Mistake Drill of every Player linking its side", async () => {
		const a = await seedPlayer(t.db, { username: "shared" });
		const b = await seedPlayer(t.db, { username: "shared" });
		const gameId = await seedGame(t.db, { white: "shared", black: "opp" });
		await linkGame(t.db, { ...a, gameId, colour: "white" });
		await linkGame(t.db, { ...b, gameId, colour: "white" });
		await enqueueGameAnalysis(t.db, {
			gameId,
			playerId: a.playerId,
			priority: 2,
		});

		await engine();
		await derive();
		// Mistakes found, but none ready: no Drills yet.
		expect(await drillsOf(a.playerId)).toEqual([]);

		await engine();
		await derive();
		const ready = await readyIds(gameId);
		expect(ready.length).toBeGreaterThan(0);
		for (const p of [a, b]) {
			const rows = await drillsOf(p.playerId);
			expect(rows.map((r) => r.id).sort()).toEqual(ready);
			for (const r of rows) {
				expect(r.kind).toBe("mistake");
				expect(r.source).toMatchObject({ kind: "mistake", gameId });
				expect(r.addedAt).toEqual(NOW);
				expect(r.retiredAt).toBeNull();
			}
		}

		// Running derive again adds nothing.
		await derive();
		expect((await drillsOf(a.playerId)).length).toBe(ready.length);
	});

	test("drill.from-mistake: a Player who links an already Analysed Game gets its Drills", async () => {
		const a = await seedPlayer(t.db, { username: "first" });
		const gameId = await seedGame(t.db, { white: "first", black: "opp" });
		await linkGame(t.db, { ...a, gameId, colour: "white" });
		await enqueueGameAnalysis(t.db, {
			gameId,
			playerId: a.playerId,
			priority: 2,
		});
		await engine();
		await derive();
		await engine();
		await derive();

		const late = await seedPlayer(t.db, { username: "first" });
		await linkGame(t.db, { ...late, gameId, colour: "white" });
		await enqueueGameAnalysis(t.db, {
			gameId,
			playerId: late.playerId,
			priority: 2,
		});
		await derive();
		expect((await drillsOf(late.playerId)).map((r) => r.id).sort()).toEqual(
			await readyIds(gameId),
		);
	});

	test("drill.from-mistake: the 0003 migration gives Mistakes ready before 002 their Drills, as derive would", async () => {
		const { playerId, gameId } = await playerWithDrills("before");
		const fromDerive = await drillsOf(playerId);
		await t.db.delete(drill).where(eq(drill.playerId, playerId));

		const backfill = await Bun.file(
			new URL(
				"../../drizzle/0003_backfill_mistake_drills.sql",
				import.meta.url,
			),
		).text();
		await t.db.execute(sql.raw(backfill));
		await t.db.execute(sql.raw(backfill));

		const rows = await drillsOf(playerId);
		expect(rows.map((r) => r.id)).toEqual(await readyIds(gameId));
		expect(rows.map(({ addedAt: _a, seq: _s, tx: _t, ...r }) => r)).toEqual(
			fromDerive.map(({ addedAt: _a, seq: _s, tx: _t, ...r }) => r),
		);
	});

	test("002 US4.2 firstrun.mistakes-join: derive tells open Sessions to refetch and trainingView then lists the new Drills", async () => {
		const p = await seedPlayer(t.db);
		const gameId = await seedGame(t.db, { white: p.username, black: "opp" });
		await linkGame(t.db, { ...p, gameId, colour: "white", source: "new" });
		await enqueueGameAnalysis(t.db, {
			gameId,
			playerId: p.playerId,
			priority: 0,
		});
		await engine();
		await derive();
		expect(
			(await trainingView(t.db, p.playerId, NOW)).drills.filter(
				(d) => d.kind === "mistake",
			),
		).toEqual([]);

		const publish = spyOn(realtime, "publishInTx");
		try {
			await engine();
			await derive();
			const told = publish.mock.calls.filter(
				([, to, event]) =>
					to === p.playerId &&
					event.type === "invalidate" &&
					event.keys.some(
						(k) => JSON.stringify(k) === JSON.stringify(queryKeys.training),
					),
			);
			expect(told.length).toBeGreaterThan(0);
		} finally {
			publish.mockRestore();
		}

		const view = await trainingView(t.db, p.playerId, NOW);
		const ready = await readyIds(gameId);
		expect(view.drills.map((d) => d.id).sort()).toEqual(ready);
		expect(
			(await mistakeDrillViews(t.db, p.playerId, ready))
				.map((m) => m.id)
				.sort(),
		).toEqual(ready);
		expect(view.firstRun).toBe(false);
	});

	test("mistakeDrillViews: each Mistake Drill's board is the position before the Mistake with every legal move's score", async () => {
		const p = await seedPlayer(t.db);
		const gameId = await seedGame(t.db, { white: p.username, black: "opp" });
		await linkGame(t.db, { ...p, gameId, colour: "white" });
		await enqueueGameAnalysis(t.db, {
			gameId,
			playerId: p.playerId,
			priority: 2,
		});
		await engine();
		await derive();
		await engine();
		await derive();

		const [m] = await t.db
			.select()
			.from(mistake)
			.where(eq(mistake.gameId, gameId))
			.orderBy(asc(mistake.ply))
			.limit(1);
		if (!m) throw new Error("no Mistake");
		const [board] = await mistakeDrillViews(t.db, p.playerId, [
			mistakeDrillId(gameId, m.ply),
		]);
		expect(board).toMatchObject({
			id: mistakeDrillId(gameId, m.ply),
			gameId,
			colour: "white",
			fen: m.fen,
			played: m.played,
			best: m.best,
			area: m.area,
			phase: m.phase,
		});
		expect(board?.pv[0]).toBe(m.best);
		expect(board?.moveEvals.length).toBeGreaterThan(0);
		expect(board?.url).toContain("chess.com");
	});

	test("002 link.switch-back: a Set Aside account's Drills leave training and come back with their Answers on relink", async () => {
		const p = await playerWithDrills("alice");
		const [first] = await readyIds(p.gameId);
		if (!first) throw new Error("no Drill");
		await appendAnswer(t.db, p.playerId, answerEntry(first, NOW));

		const before = await trainingView(t.db, p.playerId, NOW);
		expect(before.drills.map((d) => d.id)).toContain(first);
		expect(before.answers.map((a) => a.drillId)).toEqual([first]);

		// Switch to bob: alice is Set Aside.
		await t.db
			.update(linkedAccount)
			.set({ active: false, setAsideAt: NOW })
			.where(eq(linkedAccount.playerId, p.playerId));
		await t.db
			.insert(linkedAccount)
			.values({ playerId: p.playerId, username: "bob", active: true });
		const aside = await trainingView(t.db, p.playerId, NOW);
		expect(aside.drills).toEqual([]);
		expect(aside.answers).toEqual([]);
		expect(await mistakeDrillViews(t.db, p.playerId, [first])).toEqual([]);

		// Switch back: the same Drills and Answers.
		await t.db
			.update(linkedAccount)
			.set({ active: false, setAsideAt: NOW })
			.where(eq(linkedAccount.username, "bob"));
		await t.db
			.update(linkedAccount)
			.set({ active: true, setAsideAt: null })
			.where(eq(linkedAccount.username, "alice"));
		expect(await trainingView(t.db, p.playerId, NOW)).toEqual(before);
	});

	test("answer.records: an Answer keeps its moves, time, verdict, grade, Focus rule and when", async () => {
		const p = await playerWithDrills();
		const [first] = await readyIds(p.gameId);
		if (!first) throw new Error("no Drill");
		const entry = answerEntry(first, NOW, { grade: "again", moves: ["a2a3"] });
		entry.payload.rule = "clock";
		entry.payload.timedOut = true;
		expect(await appendAnswer(t.db, p.playerId, entry)).toEqual({
			stored: true,
		});

		const [row] = await t.db
			.select()
			.from(logEntry)
			.where(eq(logEntry.id, entry.id));
		expect(row).toMatchObject({
			playerId: p.playerId,
			kind: "answer",
			madeAt: NOW,
			deviceId: "phone",
			payload: entry.payload,
		});
		const [type] = await t.db.execute<{ type: string }>(
			sql`select jsonb_typeof(payload) as type from log_entry`,
		);
		expect(type).toEqual({ type: "object" });
		expect((await trainingView(t.db, p.playerId, NOW)).answers).toEqual([
			{
				id: entry.id,
				drillId: first,
				madeAt: NOW.toISOString(),
				grade: "again",
				ms: 4200,
			},
		]);
	});

	test("answer.immutable: a resend of the same id stores nothing and changes nothing, even with another payload", async () => {
		const p = await playerWithDrills();
		const [first] = await readyIds(p.gameId);
		if (!first) throw new Error("no Drill");
		const entry = answerEntry(first, NOW, { grade: "good" });
		expect(await appendAnswer(t.db, p.playerId, entry)).toEqual({
			stored: true,
		});
		expect(await appendAnswer(t.db, p.playerId, entry)).toEqual({
			stored: false,
		});
		const changed = answerEntry(first, new Date("2026-12-29T00:00:00Z"), {
			id: entry.id,
			grade: "again",
		});
		expect(await appendAnswer(t.db, p.playerId, changed)).toEqual({
			stored: false,
		});

		const rows = await t.db
			.select()
			.from(logEntry)
			.where(eq(logEntry.kind, "answer"));
		expect(rows.length).toBe(1);
		expect(rows[0]?.payload).toEqual(entry.payload);
		expect(rows[0]?.madeAt).toEqual(NOW);
	});

	test("answer.records: an Answer to a Drill the Player does not have stores nothing", async () => {
		const p = await playerWithDrills("alice");
		const other = await playerWithDrills("carol");
		const [theirs] = await readyIds(other.gameId);
		if (!theirs) throw new Error("no Drill");

		const refused = [
			answerEntry(theirs, NOW),
			answerEntry(`m:${p.gameId}:99`, NOW),
			answerEntry("p:NOPE1", NOW),
			answerEntry(
				"o:white:rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w:e2e4",
				NOW,
			),
			answerEntry("x:1", NOW),
		];
		for (const entry of refused)
			await expect(
				appendAnswer(t.db, p.playerId, entry),
			).rejects.toBeInstanceOf(AnswerRefused);
		const bad = answerEntry(theirs, NOW);
		await expect(
			appendAnswer(t.db, p.playerId, {
				...bad,
				payload: { ...bad.payload, grade: "perfect" },
			}),
		).rejects.toThrow();
		await expect(
			appendAnswer(t.db, p.playerId, {
				...bad,
				payload: { ...bad.payload, extra: 1 },
			}),
		).rejects.toThrow();
		expect(await t.db.select().from(logEntry)).toEqual([]);
	});

	test("an Answer tells the Player's open Sessions to refetch", async () => {
		const p = await playerWithDrills();
		const [first] = await readyIds(p.gameId);
		if (!first) throw new Error("no Drill");
		const publish = spyOn(realtime, "publishInTx");
		try {
			await appendAnswer(t.db, p.playerId, answerEntry(first, NOW));
			expect(publish.mock.calls.map(([, to, e]) => [to, e])).toEqual([
				[
					p.playerId,
					{ type: "invalidate", keys: [queryKeys.training], source: null },
				],
			]);
		} finally {
			publish.mockRestore();
		}
	});

	test("retireGoneDrills: a Drill whose Game is gone is retired with a new seq and leaves training", async () => {
		const p = await playerWithDrills();
		const keep = await seedPlayer(t.db, { username: "keeper" });
		await addAnalysedGame(t.db, keep.playerId, "keeper", {
			id: "kept-game",
			endTime: new Date("2026-12-21T12:00:00Z"),
			mistakes: [{ loss: 20, area: "opening" }],
		});
		await addMistakeDrills(t.db, "kept-game", NOW);
		const before = await drillsOf(p.playerId);

		await t.db.delete(playerGame).where(eq(playerGame.gameId, p.gameId));
		await t.db.execute(sql`delete from game where id = ${p.gameId}`);
		const later = new Date("2026-12-29T00:00:00Z");
		expect(await retireGoneDrills(t.db, later)).toBe(before.length);

		const after = await drillsOf(p.playerId);
		for (const [i, row] of after.entries()) {
			expect(row.retiredAt).toEqual(later);
			expect(row.seq).toBeGreaterThan(
				before[i]?.seq ?? Number.POSITIVE_INFINITY,
			);
		}
		expect((await drillsOf(keep.playerId))[0]?.retiredAt).toBeNull();
		expect(await retireGoneDrills(t.db, later)).toBe(0);
	});

	test("schedule.new-limit puzzle.player-rating: a Player with no Game gets the default new limit of 10, rating 1500, no Drills and a first-run Session", async () => {
		const p = await seedPlayer(t.db);
		const view = await trainingView(t.db, p.playerId, NOW);
		expect(view).toMatchObject({
			day: "2026-12-28",
			timeZone: "UTC",
			focus: null,
			newLimit: 10,
			rating: 1500,
			drills: [],
			answers: [],
			firstRun: true,
		});
		expect(view.winningLine).toBeGreaterThan(50);
	});

	test("a Mistake Drill's Answer is accepted for any ready Mistake of the Player's side", async () => {
		const p = await seedPlayer(t.db, { username: "dora" });
		await addAnalysedGame(t.db, p.playerId, "dora", {
			id: "dora-g",
			endTime: new Date("2026-12-20T12:00:00Z"),
			colour: "black",
		});
		await addMistake(t.db, {
			gameId: "dora-g",
			ply: 11,
			colour: "black",
			loss: 20,
			area: "rushed",
		});
		await addMistake(t.db, {
			gameId: "dora-g",
			ply: 12,
			colour: "white",
			loss: 20,
			area: "rushed",
		});
		await addMistakeDrills(t.db, "dora-g", NOW);
		expect((await drillsOf(p.playerId)).map((d) => d.id)).toEqual([
			"m:dora-g:11",
		]);
		expect(
			await appendAnswer(
				t.db,
				p.playerId,
				answerEntry("m:dora-g:11", NOW, { id: entryId() }),
			),
		).toEqual({ stored: true });
		await expect(
			appendAnswer(t.db, p.playerId, answerEntry("m:dora-g:12", NOW)),
		).rejects.toBeInstanceOf(AnswerRefused);
	});

	/** A Player whose 3 White Games all open 1.e4, with the Repertoire built. */
	async function openingPlayer(username: string) {
		const p = await seedPlayer(t.db, { username });
		for (let i = 0; i < 3; i++) {
			const gameId = await seedGame(t.db, { white: username, black: "opp" });
			await linkGame(t.db, { ...p, gameId, colour: "white" });
		}
		await buildForPlayer(
			recordingDeps(t.db, () => NOW),
			p.playerId,
		);
		return p;
	}

	test("003 opening-drill.per-move: trainingView gives each Opening Drill its line-play cost and how often the Games reached it", async () => {
		const p = await openingPlayer("olga");
		const view = await trainingView(t.db, p.playerId, NOW);
		const id = openingDrillId("white", START_KEY, "e2e4");
		const info = view.drills.find((d) => d.id === id);
		expect(info).toMatchObject({
			kind: "opening",
			area: null,
			phase: "opening",
			costSeconds: OPENING_SECONDS_PER_MOVE,
			reached: 3,
			gameEndTime: null,
		});
		expect(view.repertoire.bases.map((b) => b.colour)).toEqual([
			"white",
			"black",
		]);
	});

	test("003 opening-drill.answers-every-move: an Opening Drill's Answer is accepted while its row exists, retired or not, and refused for a Drill the Player lacks", async () => {
		const p = await openingPlayer("oleg");
		const id = openingDrillId("white", START_KEY, "e2e4");
		expect(await appendAnswer(t.db, p.playerId, answerEntry(id, NOW))).toEqual({
			stored: true,
		});

		// The Player replaces 1.e4: its Drill retires, and an Answer made
		// offline before the edit arrived still lands.
		await appendRepertoireEdit(t.db, recordingDeps(t.db).send, p.playerId, {
			id: entryId(),
			madeAt: NOW.toISOString(),
			deviceId: "phone",
			payload: {
				colour: "white",
				positionKey: START_KEY,
				op: "replace",
				uci: "d2d4",
			},
		});
		const [row] = await t.db
			.select({ retiredAt: drill.retiredAt })
			.from(drill)
			.where(and(eq(drill.playerId, p.playerId), eq(drill.id, id)));
		expect(row?.retiredAt).not.toBeNull();
		expect(await appendAnswer(t.db, p.playerId, answerEntry(id, NOW))).toEqual({
			stored: true,
		});

		await expect(
			appendAnswer(
				t.db,
				p.playerId,
				answerEntry(openingDrillId("white", START_KEY, "c2c4"), NOW),
			),
		).rejects.toBeInstanceOf(AnswerRefused);
		const other = await seedPlayer(t.db, { username: "olaf" });
		await expect(
			appendAnswer(t.db, other.playerId, answerEntry(id, NOW)),
		).rejects.toBeInstanceOf(AnswerRefused);
	});
});
