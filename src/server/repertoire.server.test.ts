import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { and, asc, eq } from "drizzle-orm";

import { openingDrillId } from "#/domain/drill-id";
import { childKey, START_KEY } from "#/domain/position-key";
import { effectiveTrees } from "#/domain/repertoire-edits";
import type {
	Band,
	RepertoireEditEntry,
	RepertoireEditPayload,
} from "#/domain/repertoire-types";
import { queryKeys } from "#/lib/query-keys";
import {
	drill,
	engineJob,
	explorerCache,
	linkedAccount,
	logEntry,
	playerGame,
	positionEval,
	repertoireBase,
	repertoireEval,
} from "#/server/db/schema.server";
import { realtime } from "#/server/realtime.server";

import { appendAnswer } from "./answers.server";
import { trainingView } from "./drills.server";
import { answerEntry, entryId } from "./drills.server.testing";
import {
	linkGame,
	openTestDb,
	recordingDeps,
	seedGame,
	seedPlayer,
	type TestDb,
	testDatabaseUrl,
} from "./jobs/testing.server";
import {
	appendRepertoireEdit,
	buildForPlayer,
	buildWhereExplorerChanged,
	RepertoireEditRefused,
	repertoireData,
	repertoireView,
	runRepertoireBuild,
	wakeRepertoireBuilds,
} from "./repertoire.server";

const NOW = new Date("2026-12-28T12:00:00Z");
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

const E4 = "e2e4 e7e5 g1f3 b8c6 f1c4 f8c5".split(" ");
const D4 = "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6".split(" ");
const AFTER_E4 = childKey(START_KEY, "e2e4") as string;
const AFTER_D4 = childKey(START_KEY, "d2d4") as string;

describe.skipIf(!testDatabaseUrl)("repertoire.server", () => {
	let t: TestDb;
	let token: string | undefined;
	beforeEach(async () => {
		t = await openTestDb("cc_repertoire");
		token = process.env.LICHESS_TOKEN;
		delete process.env.LICHESS_TOKEN;
	});
	afterEach(async () => {
		if (token === undefined) delete process.env.LICHESS_TOKEN;
		else process.env.LICHESS_TOKEN = token;
		await t?.database.drop();
	});

	/** A Player whose Backfill is done. */
	async function player() {
		const p = await seedPlayer(t.db);
		await t.db
			.update(linkedAccount)
			.set({ backfillState: "done" })
			.where(eq(linkedAccount.playerId, p.playerId));
		return p;
	}

	/** `count` Games of `moves`, the Player on `colour`. */
	async function games(
		p: { playerId: string; username: string },
		colour: "white" | "black",
		moves: string[],
		count: number,
	) {
		for (let i = 0; i < count; i++) {
			const gameId = await seedGame(t.db, {
				white: colour === "white" ? p.username : "rival",
				black: colour === "black" ? p.username : "rival",
				moves,
				endTime: new Date(NOW.getTime() - (i + 1) * 3600_000),
			});
			await linkGame(t.db, { ...p, gameId, colour });
		}
	}

	const build = (playerId: string, now = NOW) => {
		const deps = recordingDeps(t.db, () => now);
		return { deps, run: buildForPlayer(deps, playerId) };
	};

	async function openingRows(playerId: string) {
		return t.db
			.select()
			.from(drill)
			.where(and(eq(drill.playerId, playerId), eq(drill.kind, "opening")))
			.orderBy(asc(drill.id));
	}

	const live = async (playerId: string) =>
		(await openingRows(playerId))
			.filter((r) => r.retiredAt === null)
			.map((r) => r.id);

	async function edit(
		playerId: string,
		payload: RepertoireEditPayload,
		madeAt = NOW,
	) {
		const deps = recordingDeps(t.db);
		const entry: RepertoireEditEntry & { deviceId: string } = {
			id: entryId(),
			madeAt: madeAt.toISOString(),
			deviceId: "phone",
			payload,
		};
		const result = await appendRepertoireEdit(t.db, deps.send, playerId, entry);
		return { ...result, sent: deps.sent, entry };
	}

	const whiteTree = async (playerId: string) =>
		effectiveTrees(await repertoireData(t.db, playerId)).find(
			(tree) => tree.colour === "white",
		);
	const blackTree = async (playerId: string) =>
		effectiveTrees(await repertoireData(t.db, playerId)).find(
			(tree) => tree.colour === "black",
		);

	test("003 repertoire.built-after-backfill: the build writes one tree per colour and an Opening Drill per Player move, and tells open pages", async () => {
		const p = await player();
		await games(p, "white", E4, 3);
		await games(p, "black", D4, 2);
		const publish = spyOn(realtime, "publishInTx");
		try {
			const { run } = build(p.playerId);
			expect((await run).changed).toBe(true);
			expect(publish).toHaveBeenCalledWith(expect.anything(), p.playerId, {
				type: "invalidate",
				keys: [queryKeys.repertoire, queryKeys.training],
				source: null,
			});
		} finally {
			publish.mockRestore();
		}

		const bases = await t.db
			.select()
			.from(repertoireBase)
			.where(eq(repertoireBase.playerId, p.playerId))
			.orderBy(asc(repertoireBase.colour));
		expect(bases.map((b) => b.colour)).toEqual(["black", "white"]);
		expect(bases.every((b) => b.builtAt.getTime() === NOW.getTime())).toBe(
			true,
		);

		const ids = await live(p.playerId);
		expect(ids).toContain(openingDrillId("white", START_KEY, "e2e4"));
		expect(ids).toContain(openingDrillId("black", AFTER_D4, "d7d5"));
		const row = (await openingRows(p.playerId))[0];
		expect(row).toMatchObject({
			kind: "opening",
			area: null,
			phase: "opening",
		});
		expect(row?.source).toMatchObject({ kind: "opening" });

		// The weekly run fans out to Players whose Backfill is done.
		const fan = recordingDeps(t.db, () => NOW);
		await runRepertoireBuild(fan, { reason: "weekly" });
		expect(fan.sent).toEqual([
			{
				queue: "repertoire-build",
				data: { playerId: p.playerId, reason: "weekly" },
				opts: undefined,
			},
		]);
	});

	test("003 repertoire.built-after-backfill: the sweep's delayed build builds only a Player who still has no Repertoire", async () => {
		const built = await player();
		const missing = await player();
		await games(built, "white", E4, 3);
		await games(missing, "white", E4, 3);
		await build(built.playerId).run;

		const sweep = recordingDeps(t.db, () => later(24 * 60));
		await runRepertoireBuild(sweep, {
			playerId: built.playerId,
			reason: "sweep",
		});
		await runRepertoireBuild(sweep, {
			playerId: missing.playerId,
			reason: "sweep",
		});
		const bases = await t.db
			.select({
				playerId: repertoireBase.playerId,
				builtAt: repertoireBase.builtAt,
			})
			.from(repertoireBase)
			.where(eq(repertoireBase.colour, "white"))
			.orderBy(asc(repertoireBase.playerId));
		expect(bases).toEqual([
			{ playerId: built.playerId, builtAt: NOW },
			{ playerId: missing.playerId, builtAt: later(24 * 60) },
		]);
	});

	test("003 US4.2: an evaluated Game of one colour leaves the other colour's tree unwritten", async () => {
		const p = await player();
		await games(p, "white", E4, 3);
		await games(p, "black", D4, 3);
		await build(p.playerId).run;
		const seqs = async () =>
			t.db
				.select({ colour: repertoireBase.colour, seq: repertoireBase.seq })
				.from(repertoireBase)
				.where(eq(repertoireBase.playerId, p.playerId))
				.orderBy(asc(repertoireBase.colour));
		const before = await seqs();

		const [black] = await t.db
			.select({ gameId: playerGame.gameId })
			.from(playerGame)
			.where(
				and(
					eq(playerGame.playerId, p.playerId),
					eq(playerGame.colour, "black"),
				),
			)
			.limit(1);
		await t.db.insert(positionEval).values(
			D4.map((_, ply) => ({
				gameId: black?.gameId as string,
				ply,
				cp: 20,
				mate: null,
				best: null,
			})),
		);
		await build(p.playerId, later(5)).run;
		const after = await seqs();
		expect(after[1]).toEqual(before[1] as (typeof after)[number]);
		expect(after[0]?.seq).not.toBe(before[0]?.seq);
	});

	test("003 US4.1 opening-drill.new-move-new-drill: when the Player switches move, the rebuild retires the old Drill with its Answers kept and adds the new one", async () => {
		const p = await player();
		await games(p, "white", E4, 3);
		await build(p.playerId).run;
		const oldId = openingDrillId("white", START_KEY, "e2e4");
		const newId = openingDrillId("white", START_KEY, "d2d4");
		expect(await live(p.playerId)).toContain(oldId);
		const answer = answerEntry(oldId, NOW, { moves: ["e2e4"] });
		expect((await appendAnswer(t.db, p.playerId, answer)).stored).toBe(true);

		await games(p, "white", D4, 5);
		expect((await build(p.playerId, later(60)).run).changed).toBe(true);

		const rows = await openingRows(p.playerId);
		const old = rows.find((r) => r.id === oldId);
		expect(old?.retiredAt).toEqual(later(60));
		const added = rows.find((r) => r.id === newId);
		expect(added?.retiredAt).toBeNull();
		expect(added?.addedAt).toEqual(later(60));
		expect((await whiteTree(p.playerId))?.nodes[START_KEY]?.move?.uci).toBe(
			"d2d4",
		);

		// The Answer stays in the log; the Session no longer holds the old Drill.
		const kept = await t.db
			.select({ id: logEntry.id })
			.from(logEntry)
			.where(eq(logEntry.id, answer.id));
		expect(kept).toHaveLength(1);
		const view = await trainingView(t.db, p.playerId, later(60));
		const viewIds = view.drills.map((d) => d.id);
		expect(viewIds).not.toContain(oldId);
		expect(viewIds).toContain(newId);
	});

	test("003 US4.2: a rebuild with nothing new changes no tree, no seq and no Drill", async () => {
		const p = await player();
		await games(p, "white", E4, 3);
		await games(p, "black", E4, 2);
		await build(p.playerId).run;
		const snapshot = async () => ({
			bases: await t.db
				.select()
				.from(repertoireBase)
				.where(eq(repertoireBase.playerId, p.playerId))
				.orderBy(asc(repertoireBase.colour)),
			drills: await openingRows(p.playerId),
		});
		const before = await snapshot();
		expect(before.drills.length).toBeGreaterThan(0);

		const publish = spyOn(realtime, "publishInTx");
		const week = later(7 * 24 * 60);
		try {
			const result = await build(p.playerId, week).run;
			expect(result.changed).toBe(false);
			expect(publish).not.toHaveBeenCalled();
		} finally {
			publish.mockRestore();
		}
		// Only built_at moves, so an engine job that finished before this
		// build wakes no later one.
		const after = await snapshot();
		expect(after.bases.map((b) => b.builtAt)).toEqual([week, week]);
		const withoutBuiltAt = (s: typeof before) => ({
			...s,
			bases: s.bases.map(({ builtAt: _b, ...rest }) => rest),
		});
		expect(withoutBuiltAt(after)).toEqual(withoutBuiltAt(before));
	});

	test("003 US3.4 edit.sticks: a rebuild from new Games keeps a replaced move and a removed reply", async () => {
		const p = await player();
		await games(p, "white", E4, 3);
		await games(p, "black", E4, 3);
		await games(p, "black", D4, 3);
		await build(p.playerId).run;
		expect((await blackTree(p.playerId))?.nodes[AFTER_D4]?.move?.uci).toBe(
			"d7d5",
		);

		const replaced = await edit(p.playerId, {
			colour: "white",
			positionKey: START_KEY,
			op: "replace",
			uci: "c2c4",
		});
		expect(replaced.stored).toBe(true);
		const removed = await edit(p.playerId, {
			colour: "black",
			positionKey: START_KEY,
			op: "remove_reply",
			uci: "d2d4",
		});
		expect(removed.stored).toBe(true);
		// The Drills follow the edit at once; the build 10 s later fills below it.
		expect(await live(p.playerId)).toContain(
			openingDrillId("white", START_KEY, "c2c4"),
		);
		expect(await live(p.playerId)).not.toContain(
			openingDrillId("white", START_KEY, "e2e4"),
		);
		expect(await live(p.playerId)).not.toContain(
			openingDrillId("black", AFTER_D4, "d7d5"),
		);
		expect(replaced.sent).toHaveLength(1);
		expect(replaced.sent[0]?.queue).toBe("repertoire-build");
		expect(replaced.sent[0]?.data).toEqual({
			playerId: p.playerId,
			reason: "edit",
		});
		expect(replaced.sent[0]?.opts?.startAfter).toBeInstanceOf(Date);

		// More Games of the built moves, then rebuild: the edits stay.
		await games(p, "white", E4, 4);
		await games(p, "black", D4, 4);
		expect((await build(p.playerId, later(60)).run).changed).toBe(true);
		const white = await whiteTree(p.playerId);
		expect(white?.nodes[START_KEY]?.move?.uci).toBe("c2c4");
		const black = await blackTree(p.playerId);
		expect(black?.nodes[START_KEY]?.replies?.map((r) => r.uci)).not.toContain(
			"d2d4",
		);
		expect(black?.nodes[AFTER_E4]?.move?.uci).toBe("e7e5");
		const ids = await live(p.playerId);
		expect(ids).toContain(openingDrillId("white", START_KEY, "c2c4"));
		expect(ids).not.toContain(openingDrillId("white", START_KEY, "e2e4"));
		expect(ids).not.toContain(openingDrillId("black", AFTER_D4, "d7d5"));
	});

	test("003 outcome.edit-survives: an edit survives every later rebuild until the Player resets it, and the reset brings back the built move and its Drill", async () => {
		const p = await player();
		await games(p, "white", E4, 3);
		await build(p.playerId).run;
		const builtId = openingDrillId("white", START_KEY, "e2e4");
		const editedId = openingDrillId("white", START_KEY, "g1f3");
		const [firstBuilt] = (await openingRows(p.playerId)).filter(
			(r) => r.id === builtId,
		);

		await edit(p.playerId, {
			colour: "white",
			positionKey: START_KEY,
			op: "replace",
			uci: "g1f3",
		});
		for (let week = 1; week <= 3; week++) {
			await games(p, "white", E4, 1);
			await build(p.playerId, later(week * 7 * 24 * 60)).run;
			expect((await whiteTree(p.playerId))?.nodes[START_KEY]?.move?.uci).toBe(
				"g1f3",
			);
			expect(await live(p.playerId)).toContain(editedId);
			expect(await live(p.playerId)).not.toContain(builtId);
		}

		await edit(
			p.playerId,
			{ colour: "white", positionKey: START_KEY, op: "reset" },
			later(4 * 7 * 24 * 60),
		);
		expect((await whiteTree(p.playerId))?.nodes[START_KEY]?.move?.uci).toBe(
			"e2e4",
		);
		const rows = await openingRows(p.playerId);
		const back = rows.find((r) => r.id === builtId);
		// Un-retired with its first addedAt, so its schedule goes on from its Answers.
		expect(back?.retiredAt).toBeNull();
		expect(back?.addedAt).toEqual(firstBuilt?.addedAt as Date);
		expect(back?.seq).toBeGreaterThan(firstBuilt?.seq as number);
		expect(rows.find((r) => r.id === editedId)?.retiredAt).not.toBeNull();
	});

	test("003 edit.replace-move: an illegal edit is refused, and a resent edit stores nothing new", async () => {
		const p = await player();
		await games(p, "white", E4, 3);
		await build(p.playerId).run;
		await expect(
			edit(p.playerId, {
				colour: "white",
				positionKey: START_KEY,
				op: "replace",
				uci: "e2e5",
			}),
		).rejects.toBeInstanceOf(RepertoireEditRefused);
		await expect(
			edit(p.playerId, {
				colour: "white",
				positionKey: AFTER_E4,
				op: "replace",
				uci: "e7e5",
			}),
		).rejects.toBeInstanceOf(RepertoireEditRefused);
		await expect(
			edit(p.playerId, {
				colour: "white",
				positionKey: START_KEY,
				op: "add_reply",
				uci: "e2e4",
			}),
		).rejects.toBeInstanceOf(RepertoireEditRefused);
		// A reset names no move, but its position must still be one.
		await expect(
			edit(p.playerId, {
				colour: "white",
				positionKey: "xxxxxxxxxxxxxxxxxxxxxxxx w - -",
				op: "reset",
			}),
		).rejects.toBeInstanceOf(RepertoireEditRefused);

		const first = await edit(p.playerId, {
			colour: "white",
			positionKey: START_KEY,
			op: "replace",
			uci: "d2d4",
		});
		const again = await appendRepertoireEdit(
			t.db,
			recordingDeps(t.db).send,
			p.playerId,
			{
				...first.entry,
				payload: { ...first.entry.payload, uci: "c2c4" },
			},
		);
		expect(again.stored).toBe(false);
		const edits = (await repertoireData(t.db, p.playerId)).edits;
		expect(edits).toHaveLength(1);
		expect(edits[0]?.payload.uci).toBe("d2d4");
	});

	test("003 explorer.server-token: without a lichess token the explorer is reported unavailable and never asked", async () => {
		const p = await player();
		await games(p, "black", E4, 3);
		const { deps, run } = build(p.playerId);
		await run;
		expect(deps.sent.filter((s) => s.queue === "explorer")).toEqual([]);
		const { bases } = await repertoireData(t.db, p.playerId);
		expect(bases.map((b) => b.explorer)).toEqual([
			"unavailable",
			"unavailable",
		]);
	});

	test("003 explorer.cached: with a token the build asks once per position and band, reuses the cached answer, and the engine's answer wakes the build", async () => {
		process.env.LICHESS_TOKEN = "test-token";
		const p = await player();
		await games(p, "white", E4, 3);
		const first = build(p.playerId);
		const { needs } = await first.run;
		const explorerSends = first.deps.sent.filter((s) => s.queue === "explorer");
		expect(explorerSends.length).toBeGreaterThan(0);
		const ask = explorerSends.find(
			(s) => (s.data as { positionKey: string }).positionKey === AFTER_E4,
		);
		expect(ask).toBeDefined();
		const band = (ask?.data as { band: number }).band;
		expect(ask?.opts?.singletonKey).toBe(`explorer:${AFTER_E4}|${band}`);
		expect(needs.some((n) => n.kind === "explorer" && n.key === AFTER_E4)).toBe(
			true,
		);

		// The explorer job stores an answer: 1...c5 is common at the band.
		await t.db.insert(explorerCache).values({
			positionKey: AFTER_E4,
			band: band as Band,
			body: {
				total: 1000,
				moves: [
					{ uci: "e7e5", games: 600 },
					{ uci: "c7c5", games: 400 },
				],
			},
			fetchedAt: NOW,
		});
		const second = build(p.playerId, later(5));
		expect((await second.run).changed).toBe(true);
		// The cached position is not asked again.
		expect(
			second.deps.sent.some(
				(s) =>
					s.queue === "explorer" &&
					(s.data as { positionKey: string }).positionKey === AFTER_E4,
			),
		).toBe(false);
		const afterC5 = childKey(AFTER_E4, "c7c5") as string;
		const white = await whiteTree(p.playerId);
		expect(white?.nodes[AFTER_E4]?.replies?.map((r) => r.uci)).toContain(
			"c7c5",
		);
		expect(white?.nodes[afterC5]?.move).toBeUndefined();
		// The answer to 1...c5 needs the engine: one position job.
		const jobs = await t.db
			.select()
			.from(engineJob)
			.where(eq(engineJob.kind, "position"));
		expect(jobs.map((j) => j.target)).toContain(afterC5);

		// The engine answers; derive's sweep wakes the build once.
		await t.db.insert(repertoireEval).values({
			positionKey: afterC5,
			cp: 30,
			mate: null,
			best: "g1f3",
			pv: ["g1f3"],
			nodes: 1000,
		});
		await t.db
			.update(engineJob)
			.set({ status: "done", finishedAt: later(6) })
			.where(eq(engineJob.target, afterC5));
		const wake = recordingDeps(t.db, () => later(6));
		expect(await wakeRepertoireBuilds(wake)).toBe(1);
		expect(wake.sent).toEqual([
			{
				queue: "repertoire-build",
				data: { playerId: p.playerId, reason: "needs" },
				opts: undefined,
			},
		]);
		expect((await build(p.playerId, later(7)).run).changed).toBe(true);
		expect((await whiteTree(p.playerId))?.nodes[afterC5]?.move).toEqual({
			uci: "g1f3",
			source: "reply_answer",
		});
		expect(await live(p.playerId)).toContain(
			openingDrillId("white", afterC5, "g1f3"),
		);
		expect(await wakeRepertoireBuilds(recordingDeps(t.db))).toBe(0);

		// After 30 days the answer is asked again, and until the new one
		// arrives the old one still builds the tree: no row and no Drill
		// changes (US4.2).
		const month = later(31 * 24 * 60);
		const drillsBefore = await live(p.playerId);
		const stale = build(p.playerId, month);
		expect((await stale.run).changed).toBe(false);
		expect(await live(p.playerId)).toEqual(drillsBefore);
		expect(
			stale.deps.sent.filter(
				(s) =>
					s.queue === "explorer" &&
					(s.data as { positionKey: string }).positionKey === AFTER_E4,
			),
		).toEqual([
			{
				queue: "explorer",
				data: {
					positionKey: AFTER_E4,
					band: band as Band,
					playerId: p.playerId,
				},
				opts: { singletonKey: `explorer:${AFTER_E4}|${band}` },
			},
		]);
	});

	test("003 US4.2: an evaluation that finishes while the build reads wakes one rebuild, which ends the wake", async () => {
		const p = await player();
		await games(p, "white", E4, 3);
		// The engine finishes a position in the tree after the build takes
		// its time. Whether the build read it or not, its finished_at is
		// after built_at, so the Player is woken once.
		await t.db.insert(repertoireEval).values({
			positionKey: AFTER_E4,
			cp: 30,
			mate: null,
			best: "e7e5",
			pv: ["e7e5"],
			nodes: 1000,
		});
		await t.db.insert(engineJob).values({
			kind: "position",
			target: AFTER_E4,
			playerId: p.playerId,
			priority: 4,
			status: "done",
			finishedAt: later(1),
		});
		// The clock moves past the job while the build reads.
		const times = [NOW, later(2)];
		const deps = recordingDeps(t.db, () => times.shift() ?? later(2));
		expect((await buildForPlayer(deps, p.playerId)).changed).toBe(true);
		expect(await wakeRepertoireBuilds(recordingDeps(t.db))).toBe(1);
		// The woken build reads the same inputs: no tree changes, but
		// built_at moves past the job and the wake stops.
		const again = recordingDeps(t.db, () => later(2));
		expect((await buildForPlayer(again, p.playerId)).changed).toBe(false);
		expect(await wakeRepertoireBuilds(recordingDeps(t.db))).toBe(0);
	});

	test("003 repertoire.opponent-replies: a refused or missing token keeps the cached explorer replies, and the jobs pod's start builds the trees whose explorer state changed", async () => {
		process.env.LICHESS_TOKEN = "test-token";
		const p = await player();
		await games(p, "white", E4, 3);
		const first = build(p.playerId);
		await first.run;
		const ask = first.deps.sent.find(
			(s) =>
				s.queue === "explorer" &&
				(s.data as { positionKey: string }).positionKey === AFTER_E4,
		);
		const band = (ask?.data as { band: Band }).band;
		await t.db.insert(explorerCache).values({
			positionKey: AFTER_E4,
			band,
			body: {
				total: 1000,
				moves: [
					{ uci: "e7e5", games: 600 },
					{ uci: "c7c5", games: 400 },
				],
			},
			fetchedAt: NOW,
		});
		await build(p.playerId, later(1)).run;
		const replies = async () =>
			(await whiteTree(p.playerId))?.nodes[AFTER_E4]?.replies?.map(
				(r) => r.uci,
			);
		expect(await replies()).toContain("c7c5");
		const drills = await live(p.playerId);

		// Nothing to do while the trees match the explorer's state.
		const same = recordingDeps(t.db);
		expect(await buildWhereExplorerChanged(same, true)).toBe(0);

		// The token goes away: the start builds the Player again, and the
		// rebuild drops no reply and no Drill.
		delete process.env.LICHESS_TOKEN;
		const start = recordingDeps(t.db);
		expect(await buildWhereExplorerChanged(start, false)).toBe(1);
		expect(start.sent).toEqual([
			{
				queue: "repertoire-build",
				data: { playerId: p.playerId, reason: "needs" },
				opts: undefined,
			},
		]);
		const off = build(p.playerId, later(2));
		expect((await off.run).changed).toBe(true);
		expect(off.deps.sent.filter((s) => s.queue === "explorer")).toEqual([]);
		expect(await replies()).toContain("c7c5");
		expect(await live(p.playerId)).toEqual(drills);
		const { bases } = await repertoireData(t.db, p.playerId);
		expect(bases.map((b) => b.explorer)).toEqual([
			"unavailable",
			"unavailable",
		]);

		// The token is seeded again: the start builds the Player once more.
		expect(await buildWhereExplorerChanged(recordingDeps(t.db), true)).toBe(1);
	});

	test("003 repertoire.rating-band: the Repertoire view gives the trees, the Backfill state and the band of the Player's rating", async () => {
		const fresh = await seedPlayer(t.db);
		const before = await repertoireView(t.db, fresh.playerId);
		expect(before).toEqual({
			data: { bases: [], edits: [] },
			backfillDone: false,
			band: null,
		});

		const p = await player();
		await games(p, "white", E4, 3);
		await build(p.playerId).run;
		const view = await repertoireView(t.db, p.playerId);
		expect(view.backfillDone).toBe(true);
		// seedGame rates both sides 1500: band 1400.
		expect(view.band).toBe(1400);
		expect(view.data.bases.map((b) => b.colour)).toEqual(["white", "black"]);
		const [row] = await t.db
			.select({ seq: repertoireBase.seq })
			.from(repertoireBase)
			.where(
				and(
					eq(repertoireBase.playerId, p.playerId),
					eq(repertoireBase.colour, "white"),
				),
			);
		expect(view.data.bases[0]?.seq).toBe(row?.seq as number);
	});
});
