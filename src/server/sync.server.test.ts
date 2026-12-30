/**
 * The server half of the device mirror (spec 004): push merges by id, pull
 * pages by a transaction watermark, and the puzzle reserve. Database tests
 * need TEST_DATABASE_URL; the HTTP tests also need `bun run build`.
 */
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	spyOn,
	test,
} from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
	type BuiltServer,
	CookieJar,
	follow,
	type MockAuthentik,
	startBuiltServer,
	startMockAuthentik,
} from "@viktorbarzin/auth/testing";
import { migratedTestDatabase } from "@viktorbarzin/pg/testing";
import { SQL } from "bun";
import { Chess } from "chess.js";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";
import { PgDialect } from "drizzle-orm/pg-core";

import { app } from "#/app.config";
import { START_KEY } from "#/domain/position-key";
import { CANDIDATE_THEMES } from "#/domain/puzzle-themes";
import { PUZZLE_RATING_BAND } from "#/domain/training-types";
import { CANDIDATES, type Candidate } from "#/domain/types";
import { queryKeys } from "#/lib/query-keys";
import {
	type Change,
	LOG_ENTRY_VERSION,
	type LogEntry,
	type PullQuery,
	type PullResponse,
} from "#/lib/sync-types";
import * as schema from "#/server/db/schema.server";
import {
	drill,
	linkedAccount,
	logEntry,
	playerGame,
	puzzle,
	syncTombstone,
	weaknessWeek,
} from "#/server/db/schema.server";
import type { Db } from "#/server/db.server";
import { drain } from "../../scripts/fake-engine";
import { deleteAccount } from "./account.server";
import { addMistakeDrills } from "./drills.server";
import { entryId } from "./drills.server.testing";
import { enqueueCombinationCheck } from "./engine-queue.server";
import {
	LONG_GAME,
	openTestDb,
	recordingDeps,
	seedPlayer,
	type TestDb,
	testDatabaseUrl,
} from "./jobs/testing.server";
import { appendSetting } from "./log.server";
import { addAnalysedGame } from "./player.server.testing";
import { realtime, withSync } from "./realtime.server";
import { pullPage, pushEntries, reservePuzzles } from "./sync.server";

const NOW = new Date("2026-12-28T12:00:00Z");
const PUZZLE_FEN =
	"r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3";

/** A wire log entry as the device sends it. */
function wire(
	kind: LogEntry["kind"],
	payload: Record<string, unknown>,
	opts: { madeAt?: Date; deviceId?: string; id?: string } = {},
): LogEntry {
	return {
		id: opts.id ?? entryId(),
		v: 1,
		kind,
		madeAt: (opts.madeAt ?? NOW).toISOString(),
		deviceId: opts.deviceId ?? "phone",
		payload: payload as unknown as LogEntry["payload"],
	};
}

function answer(drillId: string, opts: Parameters<typeof wire>[2] = {}) {
	return wire(
		"answer",
		{
			drillId,
			moves: ["g1f3"],
			ms: 4200,
			solved: true,
			grade: "good",
			rule: "none",
		},
		opts,
	);
}

/** Every page of one pass from `cursor`, and the cursor it ends at. */
async function pullAll(
	db: Db,
	playerId: string,
	cursor: number,
	limit = 500,
): Promise<{ pages: PullResponse[]; cursor: number }> {
	const pages: PullResponse[] = [];
	let q: PullQuery = { cursor, limit };
	for (;;) {
		const page = await pullPage(db, playerId, q);
		pages.push(page);
		if (!page.more) return { pages, cursor: page.cursor };
		if (!page.pass) throw new Error("more without a pass");
		q = { cursor, limit, passXmin: page.pass.xmin, after: page.pass.after };
	}
}

const changesOf = (pages: PullResponse[]): Change[] =>
	pages.flatMap((p) => p.changes);
const entriesOf = (pages: PullResponse[]) => pages.flatMap((p) => p.entries);

describe.skipIf(!testDatabaseUrl)("sync.server", () => {
	let t: TestDb;
	beforeEach(async () => {
		t = await openTestDb("cc_sync");
	});
	afterEach(async () => {
		await t?.database.drop();
	});

	async function addPuzzles(
		rows: { id: string; rating: number; themes: string[] }[],
	) {
		for (let i = 0; i < rows.length; i += 500)
			await t.db.insert(puzzle).values(
				rows.slice(i, i + 500).map((r) => ({
					...r,
					fen: PUZZLE_FEN,
					moves: ["f1c4", "g8f6"],
					popularity: 90,
					plays: 1000,
				})),
			);
	}

	/** A Player rated 1500 in blitz with one analysed Game holding two Mistake Drills. */
	async function trainedPlayer(username = "alice") {
		const p = await seedPlayer(t.db, { username });
		const gameId = `${username}-g1`;
		await addAnalysedGame(t.db, p.playerId, username, {
			id: gameId,
			endTime: new Date("2026-12-20T12:00:00Z"),
			rating: 1500,
			mistakes: [
				{ loss: 20, area: "middlegame" },
				{ loss: 30, area: "endgame" },
			],
		});
		await addMistakeDrills(t.db, gameId, NOW);
		return { ...p, gameId, mistakeDrill: `m:${gameId}:10` };
	}

	test("004 US3.4 mirror.puzzle-reserve: every Weakness Area candidate gets 200 unseen puzzles in the rating band, none the device holds, none already a Drill", async () => {
		const p = await trainedPlayer();
		const rows: { id: string; rating: number; themes: string[] }[] = [];
		for (const c of CANDIDATES) {
			const themes = CANDIDATE_THEMES[c];
			for (let i = 0; i < 230; i++)
				rows.push({
					id: `${c}-${String(i).padStart(4, "0")}`,
					rating:
						1500 -
						PUZZLE_RATING_BAND +
						((i * 7) % (2 * PUZZLE_RATING_BAND + 1)),
					themes: [themes[i % themes.length] as string],
				});
			// Out of the band: never sent.
			for (let i = 0; i < 20; i++)
				rows.push({
					id: `${c}-far-${i}`,
					rating: i % 2 ? 1200 : 1800,
					themes: [themes[0] as string],
				});
		}
		await addPuzzles(rows);
		expect(rows.length).toBeGreaterThanOrEqual(1300);

		for (const c of CANDIDATES) {
			const own = rows.filter(
				(r) => r.id.startsWith(`${c}-`) && !r.id.includes("far"),
			);
			const have = own.slice(0, 15).map((r) => r.id);
			const drilled = own.slice(15, 25).map((r) => r.id);
			for (const id of drilled)
				await t.db.insert(drill).values({
					playerId: p.playerId,
					id: `p:${id}`,
					kind: "puzzle",
					source: { kind: "puzzle", puzzleId: id },
					area: null,
					phase: null,
					addedAt: NOW,
				});

			const got = await reservePuzzles(t.db, p.playerId, {
				candidate: c,
				need: 200,
				have,
			});
			expect(got.exhausted).toBe(false);
			expect(got.puzzles).toHaveLength(200);
			const ids = got.puzzles.map((x) => x.id);
			expect(new Set(ids).size).toBe(200);
			for (const x of got.puzzles) {
				expect(Math.abs(x.rating - 1500)).toBeLessThanOrEqual(
					PUZZLE_RATING_BAND,
				);
				expect(x.themes.some((th) => CANDIDATE_THEMES[c].includes(th))).toBe(
					true,
				);
				expect(have).not.toContain(x.id);
				expect(drilled).not.toContain(x.id);
			}
			// 002's pool order: by id.
			expect(ids).toEqual([...ids].sort());

			// The rest of the candidate's unseen puzzles, then exhausted.
			const rest = await reservePuzzles(t.db, p.playerId, {
				candidate: c,
				need: 200,
				have: [...have, ...ids],
			});
			expect(rest.puzzles.length).toBe(230 - 15 - 10 - 200);
			expect(rest.exhausted).toBe(true);
		}
	}, 60_000);

	test("004 log.merge-by-id edits.logged settings.logged: the same batch of Answers, an edit and a setting sent twice stores each entry once and runs its side effects once", async () => {
		const p = await trainedPlayer();
		await addPuzzles([{ id: "pz1", rating: 1500, themes: ["endgame"] }]);
		const batch = [
			answer("p:pz1", { madeAt: new Date(NOW.getTime() + 2000) }),
			answer(p.mistakeDrill, { madeAt: new Date(NOW.getTime() + 1000) }),
			wire("setting", { key: "new_limit", value: 12 }),
			wire("repertoire_edit", {
				colour: "white",
				positionKey: START_KEY,
				op: "replace",
				uci: "d2d4",
			}),
		];
		const ids = batch.map((e) => e.id).sort();
		const deps = recordingDeps(t.db);

		const first = await pushEntries(t.db, p.playerId, batch, deps.send);
		expect(first.kind).toBe("ok");
		if (first.kind !== "ok") return;
		expect([...first.stored].sort()).toEqual(ids);
		const [puzzleDrill] = await t.db
			.select()
			.from(drill)
			.where(and(eq(drill.playerId, p.playerId), eq(drill.id, "p:pz1")));
		expect(puzzleDrill).toBeDefined();
		expect(deps.sent.map((s) => s.queue)).toEqual(["repertoire-build"]);

		const publish = spyOn(realtime, "publishInTx");
		try {
			const again = await pushEntries(
				t.db,
				p.playerId,
				[...batch].reverse(),
				deps.send,
			);
			expect(again.kind).toBe("ok");
			if (again.kind !== "ok") return;
			expect([...again.stored].sort()).toEqual(ids);
			expect(publish).not.toHaveBeenCalled();
		} finally {
			publish.mockRestore();
		}
		expect(deps.sent).toHaveLength(1);
		const rows = await t.db
			.select({ id: logEntry.id })
			.from(logEntry)
			.where(eq(logEntry.playerId, p.playerId));
		expect(rows.map((r) => r.id).sort()).toEqual(ids);
		const [after] = await t.db
			.select()
			.from(drill)
			.where(and(eq(drill.playerId, p.playerId), eq(drill.id, "p:pz1")));
		expect(after?.seq).toBe(puzzleDrill?.seq as number);
	});

	test("004 log.append-only: a batch with one refused entry stores nothing and names every refused entry", async () => {
		const p = await trainedPlayer();
		const good = answer(p.mistakeDrill);
		const noDrill = answer("m:no-such-game:10");
		const badSetting = wire("setting", { key: "new_limit", value: 999 });
		const malformed = { ...answer(p.mistakeDrill), id: "not-a-uuid" };
		const deps = recordingDeps(t.db);
		const result = await pushEntries(
			t.db,
			p.playerId,
			[good, noDrill, badSetting, malformed],
			deps.send,
		);
		expect(result.kind).toBe("invalid");
		if (result.kind !== "invalid") return;
		expect(result.invalid.map((i) => i.id).sort()).toEqual(
			[noDrill.id, badSetting.id, "not-a-uuid"].sort(),
		);
		for (const i of result.invalid) expect(i.reason.length).toBeGreaterThan(0);
		expect(await t.db.select().from(logEntry)).toEqual([]);

		// Without the refused entries the good one goes through.
		const ok = await pushEntries(t.db, p.playerId, [good], deps.send);
		expect(ok).toEqual({ kind: "ok", stored: [good.id] });
	});

	test("004 settings.logged reminder.off: a reminder time moved on a device is refused once no subscription is left, so reminders never show on with nothing to send them", async () => {
		const p = await trainedPlayer();
		const send = recordingDeps(t.db).send;
		const moved = wire("setting", { key: "reminder_time", value: "08:00" });
		const refused = await pushEntries(t.db, p.playerId, [moved], send);
		expect(refused.kind).toBe("invalid");
		expect(await t.db.select().from(logEntry)).toEqual([]);

		await t.db.insert(schema.pushSubscription).values({
			endpoint: "https://push.example/1",
			playerId: p.playerId,
			p256dh: "k",
			auth: "a",
		});
		expect(await pushEntries(t.db, p.playerId, [moved], send)).toEqual({
			kind: "ok",
			stored: [moved.id],
		});
	});

	test("004 log.merge-by-id: an entry of an unknown format version answers upgrade and stores nothing", async () => {
		const p = await trainedPlayer();
		const result = await pushEntries(
			t.db,
			p.playerId,
			[
				answer(p.mistakeDrill),
				{ ...answer(p.mistakeDrill), v: LOG_ENTRY_VERSION + 1 },
			],
			recordingDeps(t.db).send,
		);
		expect(result).toEqual({ kind: "upgrade" });
		expect(await t.db.select().from(logEntry)).toEqual([]);
	});

	test("004 mirror.incremental: pull pages in seq order, a Game comes as one bundle, the pass ends with more=false at its watermark, and the next pull sends what changed since", async () => {
		const p = await trainedPlayer();
		await addAnalysedGame(t.db, p.playerId, p.username, {
			id: "g2",
			endTime: new Date("2026-12-21T12:00:00Z"),
			colour: "black",
			mistakes: [{ loss: 25, area: "opening" }],
		});
		await addMistakeDrills(t.db, "g2", NOW);
		const pushed = await pushEntries(
			t.db,
			p.playerId,
			[
				answer(p.mistakeDrill),
				wire("setting", { key: "new_limit", value: 15 }),
			],
			recordingDeps(t.db).send,
		);
		expect(pushed.kind).toBe("ok");

		const { pages, cursor } = await pullAll(t.db, p.playerId, 0, 3);
		expect(pages.length).toBeGreaterThan(1);
		for (const page of pages.slice(0, -1)) {
			expect(page.more).toBe(true);
			expect(page.cursor).toBe(0);
			expect(page.changes.length + page.entries.length).toBe(3);
		}
		const last = pages.at(-1) as PullResponse;
		expect(last.more).toBe(false);
		expect(last.pass).toBeNull();
		expect(cursor).toBe(last.cursor);
		expect(cursor).toBeGreaterThan(0);

		const seqs = pages.flatMap((pg) => [
			...pg.changes.map((c) => c.seq),
			...pg.entries.map((e) => e.seq),
		]);
		expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
		expect(new Set(seqs).size).toBe(seqs.length);
		expect(Math.max(...seqs)).toBe(last.head);

		const changes = changesOf(pages);
		const keys = (table: string) =>
			changes
				.filter((c) => c.table === table)
				.map((c) => c.key)
				.sort();
		expect(keys("player_game")).toEqual([p.gameId, "g2"].sort());
		expect(keys("drill")).toEqual(
			[`m:${p.gameId}:10`, `m:${p.gameId}:12`, "m:g2:11"].sort(),
		);
		expect(keys("linked_account")).toEqual([p.username]);
		expect(keys("app_setting").length).toBeGreaterThan(0);
		const bundle = changes.find(
			(c) => c.table === "player_game" && c.key === "g2",
		);
		if (!bundle || !("row" in bundle) || bundle.table !== "player_game")
			throw new Error("no bundle");
		expect(bundle.row).toMatchObject({
			gameId: "g2",
			colour: "black",
			analysis: { state: "done" },
			flag: { result: "win" },
		});
		expect(bundle.row.mistakes).toHaveLength(1);
		expect(bundle.row.mistakes[0]).toMatchObject({
			ply: 11,
			pv: ["g1f3", "b8c6", "f1b5"],
			area: "opening",
		});
		expect(
			entriesOf(pages)
				.map((e) => e.kind)
				.sort(),
		).toEqual(["answer", "setting"]);

		// Since the watermark: a new Answer arrives; rows from before it may
		// repeat (tx at or above the watermark), never with a lower seq.
		const later = answer(`m:${p.gameId}:12`);
		await pushEntries(t.db, p.playerId, [later], recordingDeps(t.db).send);
		const next = await pullAll(t.db, p.playerId, cursor);
		expect(entriesOf(next.pages).map((e) => e.id)).toContain(later.id);
		expect(next.cursor).toBeGreaterThanOrEqual(cursor);
	});

	test("004 mirror.combination: a Mistake's Combination checks reach the device with its Game bundle once the engine stores them", async () => {
		const p = await trainedPlayer();
		const first = await pullAll(t.db, p.playerId, 0);
		const bundleOf = (pages: PullResponse[]) => {
			const c = changesOf(pages).find(
				(x) => x.table === "player_game" && x.key === p.gameId,
			);
			if (!c || !("row" in c) || c.table !== "player_game")
				throw new Error("no bundle");
			return c.row;
		};
		// combo.checks-pending: no checks yet, no field.
		for (const m of bundleOf(first.pages).mistakes)
			expect("combination" in m).toBe(false);

		// The Game's moves up to the Mistake and its stored move scores, as
		// the `moves` job leaves them; the engine starts the line there.
		await t.db
			.update(schema.game)
			.set({ moves: LONG_GAME })
			.where(eq(schema.game.id, p.gameId));
		const position = new Chess();
		for (const move of LONG_GAME.slice(0, 10))
			position.move({ from: move.slice(0, 2), to: move.slice(2, 4) });
		await t.db.insert(schema.moveEval).values(
			position.moves({ verbose: true }).map((m, i) => ({
				gameId: p.gameId,
				ply: 10,
				uci: `${m.from}${m.to}${m.promotion ?? ""}`,
				cp: i === 0 ? 50 : 0,
				mate: null,
				nodes: 1,
			})),
		);
		await enqueueCombinationCheck(t.db, {
			gameId: p.gameId,
			ply: 10,
			playerId: p.playerId,
			priority: 5,
		});
		expect(await drain(t.database.client)).toBe(1);

		const next = await pullAll(t.db, p.playerId, first.cursor);
		const [m10, m12] = bundleOf(next.pages).mistakes;
		expect(m12 && "combination" in m12).toBe(false);
		const combo = m10?.combination;
		if (!combo) throw new Error("no Combination on the pulled Mistake");
		expect(combo.length as number).toBe(combo.steps.length + 1);
		expect(combo.steps.map((s) => s.step as number)).toEqual(
			[2, 3].slice(0, combo.length - 1),
		);
		for (const st of combo.steps) {
			const ucis = st.moveEvals.map((e) => e.uci);
			expect(ucis).toEqual([...ucis].sort());
			expect(ucis).toContain(st.lineMove);
		}
	}, 60_000);

	test("004 mirror.incremental: a row committed late under a lower seq than one already pulled still reaches the device (the watermark)", async () => {
		const p = await trainedPlayer();
		// A second connection holds a write transaction open.
		const client = new SQL(t.database.url, { max: 1 });
		const other = drizzle({ client, schema }) as unknown as Db;
		try {
			let release = () => {};
			const gate = new Promise<void>((r) => {
				release = r;
			});
			let wrote = () => {};
			const written = new Promise<void>((r) => {
				wrote = r;
			});
			const slow = { id: entryId(), deviceId: "tablet" };
			const writer = other.transaction(async (tx) => {
				await appendSetting(tx, p.playerId, {
					...slow,
					key: "new_limit",
					value: 20,
					madeAt: NOW,
				});
				wrote();
				await gate;
			});
			await written;
			const fast = wire("setting", { key: "new_limit", value: 21 });
			await pushEntries(t.db, p.playerId, [fast], recordingDeps(t.db).send);

			const first = await pullAll(t.db, p.playerId, 0);
			const seen = entriesOf(first.pages);
			expect(seen.map((e) => e.id)).toContain(fast.id);
			expect(seen.map((e) => e.id)).not.toContain(slow.id);

			release();
			await writer;
			const [slowRow] = await t.db
				.select({ seq: logEntry.seq })
				.from(logEntry)
				.where(eq(logEntry.id, slow.id));
			const fastSeq = seen.find((e) => e.id === fast.id)?.seq as number;
			// The bug a seq cursor has: the late row's seq is below one already sent.
			expect(slowRow?.seq).toBeLessThan(fastSeq);

			const second = await pullAll(t.db, p.playerId, first.cursor);
			expect(entriesOf(second.pages).map((e) => e.id)).toContain(slow.id);
		} finally {
			await client.close();
		}
	});

	test("004 log.all-devices: entries from a second device reach the first by pull, and the first's reach the second", async () => {
		const p = await trainedPlayer();
		const deps = recordingDeps(t.db);
		const phone = answer(p.mistakeDrill, { deviceId: "phone" });
		await pushEntries(t.db, p.playerId, [phone], deps.send);
		const tabletStart = await pullAll(t.db, p.playerId, 0);
		const atTablet = entriesOf(tabletStart.pages).find(
			(e) => e.id === phone.id,
		);
		expect(atTablet).toMatchObject({
			id: phone.id,
			v: 1,
			kind: "answer",
			deviceId: "phone",
			madeAt: phone.madeAt,
			payload: phone.payload,
		});

		const phoneStart = await pullAll(t.db, p.playerId, 0);
		const tablet = answer(`m:${p.gameId}:12`, {
			deviceId: "tablet",
			madeAt: new Date(NOW.getTime() + 60_000),
		});
		await pushEntries(t.db, p.playerId, [tablet], deps.send);
		const phoneNext = await pullAll(t.db, p.playerId, phoneStart.cursor);
		expect(
			entriesOf(phoneNext.pages).find((e) => e.id === tablet.id),
		).toMatchObject({
			deviceId: "tablet",
			kind: "answer",
		});
	});

	test("004 mirror.incremental: a set-aside account arrives as a changed account row, and a Game that leaves the Player as a tombstone", async () => {
		const p = await trainedPlayer();
		const start = await pullAll(t.db, p.playerId, 0);

		await t.db
			.update(linkedAccount)
			.set({ active: false, setAsideAt: NOW })
			.where(eq(linkedAccount.playerId, p.playerId));
		await t.db
			.delete(playerGame)
			.where(
				and(
					eq(playerGame.playerId, p.playerId),
					eq(playerGame.gameId, p.gameId),
				),
			);

		const next = await pullAll(t.db, p.playerId, start.cursor);
		const changes = changesOf(next.pages);
		expect(
			changes.find((c) => c.table === "linked_account" && c.key === p.username),
		).toMatchObject({ row: { active: false, setAsideAt: NOW.toISOString() } });
		expect(
			changes.find((c) => c.table === "player_game" && c.key === p.gameId),
		).toMatchObject({ deleted: true });
	});

	test("004 replay.same-everywhere: weeks the rebuild does not write again leave the device as tombstones", async () => {
		const p = await trainedPlayer();
		const thresholds = {
			rushedS: { blitz: 3, rapid: 10 },
			timeTroubleShare: 0.1,
			winningLine: 0.8,
		};
		const week = (weekStart: string, cost: number) => ({
			playerId: p.playerId,
			weekStart,
			candidate: "endgame" as const,
			cost,
			games: 3,
			thresholds,
			picked: false,
		});
		await t.db
			.insert(weaknessWeek)
			.values([
				week("2026-12-07", 1),
				week("2026-12-14", 2),
				week("2026-12-21", 3),
			]);
		const start = await pullAll(t.db, p.playerId, 0);

		// As rebuildWeeks does: drop every week, write a smaller set again.
		await t.db.transaction(async (tx) => {
			await tx
				.delete(weaknessWeek)
				.where(eq(weaknessWeek.playerId, p.playerId));
			await tx.insert(weaknessWeek).values(week("2026-12-21", 4));
		});
		const next = await pullAll(t.db, p.playerId, start.cursor);

		// The device folds every change by key, newest seq winning.
		const device = new Map<string, number>();
		for (const c of [...changesOf(start.pages), ...changesOf(next.pages)]
			.filter((c) => c.table === "weakness_week")
			.sort((a, b) => a.seq - b.seq)) {
			if ("deleted" in c) device.delete(c.key);
			else device.set(c.key, (c.row as { cost: number }).cost);
		}
		expect([...device]).toEqual([["2026-12-21:endgame", 4]]);
	});

	test("004 log.append-only: deleting the account removes its tombstones with the rest of its data", async () => {
		const p = await trainedPlayer();
		await t.db.delete(playerGame).where(eq(playerGame.playerId, p.playerId));
		expect(
			(
				await t.db
					.select()
					.from(syncTombstone)
					.where(eq(syncTombstone.playerId, p.playerId))
			).length,
		).toBeGreaterThan(0);
		await deleteAccount(t.db, recordingDeps(t.db).send, p.playerId);
		expect(await t.db.select().from(syncTombstone)).toEqual([]);
	});

	test("004 mirror.automatic: every invalidate a server write publishes also names the sync key", async () => {
		expect(
			withSync({
				type: "invalidate",
				keys: [queryKeys.training],
				source: null,
			}),
		).toEqual({
			type: "invalidate",
			keys: [queryKeys.training, queryKeys.sync],
			source: null,
		});
		expect(
			withSync({ type: "invalidate", keys: [queryKeys.sync], source: "x" }),
		).toEqual({ type: "invalidate", keys: [queryKeys.sync], source: "x" });
		expect(withSync({ type: "resync" })).toEqual({ type: "resync" });

		let sent: unknown[] = [];
		await realtime.publishInTx(
			{
				execute: async (q) => {
					sent = new PgDialect().sqlToQuery(q.getSQL()).params;
				},
			},
			"someone",
			{ type: "invalidate", keys: [queryKeys.training], source: null },
		);
		const payload = JSON.parse(String(sent[1])) as {
			event: { keys: string[][] };
		};
		expect(payload.event.keys).toEqual([["training"], ["sync"]]);
	});

	test("005 US3.1 report.board report.quick-note: a Game bundle carries its moves and whether its search was quick, and the engine's progress writes resend nothing", async () => {
		const p = await trainedPlayer();
		const first = await pullAll(t.db, p.playerId, 0);
		const bundleOf = (pages: PullResponse[]) => {
			const change = changesOf(pages).find(
				(c) => c.table === "player_game" && c.key === p.gameId,
			);
			if (!change || !("row" in change) || change.table !== "player_game")
				return null;
			return change.row;
		};
		expect(bundleOf(first.pages)).toMatchObject({
			moves: ["e2e4", "e7e5"],
			analysis: { state: "done", quick: true },
		});

		// The claim's started_at, the keeper's plies_done and a tap's
		// check_requested_at are not on the device.
		await t.db
			.update(schema.analysis)
			.set({ startedAt: NOW, pliesDone: 40 })
			.where(eq(schema.analysis.gameId, p.gameId));
		await t.db
			.update(linkedAccount)
			.set({ checkRequestedAt: NOW })
			.where(eq(linkedAccount.playerId, p.playerId));
		const quiet = await pullAll(t.db, p.playerId, first.cursor);
		expect(changesOf(quiet.pages)).toEqual([]);

		// A deep search of the same Game (005 edge case: analysed again) drops the note.
		await t.db
			.update(schema.analysis)
			.set({ budget: "deep" })
			.where(eq(schema.analysis.gameId, p.gameId));
		const again = await pullAll(t.db, p.playerId, first.cursor);
		expect(bundleOf(again.pages)?.analysis).toMatchObject({ quick: false });
		// The state moving resends it too, as before 005.
		await t.db
			.update(schema.analysis)
			.set({ state: "running" })
			.where(eq(schema.analysis.gameId, p.gameId));
		const running = await pullAll(t.db, p.playerId, again.cursor);
		expect(bundleOf(running.pages)?.analysis).toMatchObject({
			state: "running",
		});
	});

	test("001 analysis.new-game-search: migration 0011 searches new Games at 2,000,000 nodes on 4 threads", async () => {
		const rows = await t.db
			.select()
			.from(schema.appSetting)
			.where(
				sql`${schema.appSetting.key} in ('engine.deep_nodes', 'engine.deep_threads', 'engine.nodes')`,
			);
		expect(Object.fromEntries(rows.map((r) => [r.key, r.value]))).toEqual({
			"engine.deep_nodes": 2_000_000,
			"engine.deep_threads": 4,
			"engine.nodes": 200_000,
		});
	});

	test("004 replay.no-stored-dates: no synced table has a next date column", async () => {
		const rows = (await t.db.execute(sql`
			select table_name, column_name from information_schema.columns
			where table_schema = 'public'
				and table_name in ('drill', 'log_entry', 'player_game', 'repertoire_base', 'sync_tombstone')
				and (column_name ilike '%next%' or column_name ilike '%due%')
		`)) as unknown as unknown[];
		expect(rows).toEqual([]);
	});
});

// The routes over HTTP, against the built server.

const APP_DIR = resolve(import.meta.dir, "../..");
const ENTRY = resolve(APP_DIR, ".output/server/index.mjs");
const httpReady = Boolean(testDatabaseUrl) && existsSync(ENTRY);

describe.skipIf(!httpReady)("/api/sync over HTTP", () => {
	let database: Awaited<ReturnType<typeof migratedTestDatabase>>;
	let mock: MockAuthentik;
	let server: BuiltServer;

	beforeAll(async () => {
		database = await migratedTestDatabase({
			adminUrl: testDatabaseUrl,
			migrationsFolder: resolve(APP_DIR, "drizzle"),
			lockKey: app.migrationLockKey,
			prefix: "cc_sync_http",
		});
		mock = await startMockAuthentik({
			clientId: app.slug,
			usersGroup: app.usersGroup,
		});
		server = await startBuiltServer({
			entry: ENTRY,
			cwd: APP_DIR,
			env: {
				DATABASE_URL: database.url,
				OIDC_DISCOVERY_URL: mock.discoveryUrl,
				OIDC_CLIENT_ID: mock.clientId,
				OIDC_CLIENT_SECRET: mock.clientSecret,
				BETTER_AUTH_SECRET: "test-secret-0123456789abcdef0123456789abcdef",
				AUTHENTIK_API_URL: mock.apiUrl,
				AUTHENTIK_READER_TOKEN: mock.readerToken,
				AUTHENTIK_APPROVER_TOKEN: mock.approverToken,
			},
			origin: (port) => ({ PUBLIC_ORIGINS: `http://127.0.0.1:${port}` }),
		});
	}, 60_000);

	afterAll(async () => {
		await server?.stop();
		await mock?.stop();
		await database?.drop();
	});

	function call(
		method: "GET" | "POST",
		path: string,
		jar: CookieJar | null,
		body?: unknown,
	) {
		return fetch(`${server.origin}${path}`, {
			method,
			redirect: "manual",
			headers: {
				origin: server.origin,
				"sec-fetch-site": "same-origin",
				"content-type": "application/json",
				...(jar ? { cookie: jar.header() } : {}),
			},
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
	}

	test("004 log.merge-by-id: push, pull and puzzles answer 401 without a session", async () => {
		for (const [method, path, body] of [
			["POST", "/api/sync/push", { entries: [] }],
			["GET", "/api/sync/pull?cursor=0", undefined],
			[
				"POST",
				"/api/sync/puzzles",
				{ candidate: "endgame", need: 1, have: [] },
			],
		] as const) {
			const res = await call(method, path, null, body);
			expect(res.status).toBe(401);
			expect((await res.json()).error.code).toBe("unauthorized");
		}
	});

	test("004 log.all-devices: a signed-in member pushes a setting, pulls it back, gets 400 for a bad entry and 409 for a newer format", async () => {
		mock.addUser({ username: "syncer@example.com", groups: [app.usersGroup] });
		mock.session = null;
		mock.loginAs = "syncer@example.com";
		const jar = new CookieJar();
		await follow(
			`${server.origin}/api/auth/start?return=%2F`,
			jar,
			server.origin,
		);

		const entry = wire("setting", { key: "new_limit", value: 14 });
		const push = await call("POST", "/api/sync/push", jar, {
			entries: [entry],
		});
		expect(push.status).toBe(200);
		expect(await push.json()).toEqual({ stored: [entry.id] });

		const pull = await call("GET", "/api/sync/pull?cursor=0&limit=2000", jar);
		expect(pull.status).toBe(200);
		const page = (await pull.json()) as PullResponse;
		expect(page.more).toBe(false);
		expect(page.entries.map((e) => e.id)).toContain(entry.id);

		const bad = wire("setting", { key: "new_limit", value: -1 });
		const refused = await call("POST", "/api/sync/push", jar, {
			entries: [bad],
		});
		expect(refused.status).toBe(400);
		expect(
			(await refused.json()).invalid.map((i: { id: string }) => i.id),
		).toEqual([bad.id]);

		const newer = await call("POST", "/api/sync/push", jar, {
			entries: [
				{
					...wire("setting", { key: "new_limit", value: 3 }),
					v: LOG_ENTRY_VERSION + 1,
				},
			],
		});
		expect(newer.status).toBe(409);
		expect(await newer.json()).toEqual({ upgrade: true });

		const puzzles = await call("POST", "/api/sync/puzzles", jar, {
			candidate: "endgame" satisfies Candidate,
			need: 5,
			have: [],
		});
		expect(puzzles.status).toBe(200);
		expect(await puzzles.json()).toEqual({ puzzles: [], exhausted: true });
	});
});
