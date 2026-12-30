/**
 * The device's views equal the server's on the same data
 * (`offline.full-training`, `replay.same-everywhere`): a Player with tens of
 * Games and Mistakes, a Set Aside account, a Focus with its weeks, Opening
 * Drills and an edit, puzzle Drills, Answers and settings, seeded through
 * the server helpers, pulled page by page into a device store, and read
 * back through both sides at the same instant.
 */
import "fake-indexeddb/auto";

import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { START_KEY } from "#/domain/position-key";
import { CANDIDATES, type Candidate } from "#/domain/types";
import type { PullQuery } from "#/lib/sync-types";
import { appendAnswer } from "#/server/answers.server";
import {
	combination,
	combinationMoveEval,
	combinationStep,
	linkedAccount,
	puzzle,
} from "#/server/db/schema.server";
import {
	addMistakeDrills,
	mistakeDrillViews,
	trainingView,
} from "#/server/drills.server";
import { answerEntry, entryId } from "#/server/drills.server.testing";
import { focusView, runFocusWeekly } from "#/server/focus.server";
import {
	linkGame,
	openTestDb,
	recordingDeps,
	seedGame,
	seedPlayer,
	type TestDb,
	testDatabaseUrl,
} from "#/server/jobs/testing.server";
import { appendSetting, type SettingKey } from "#/server/log.server";
import { meView } from "#/server/player.server";
import { addAnalysedGame } from "#/server/player.server.testing";
import { progressView } from "#/server/progress.server";
import {
	appendRepertoireEdit,
	buildForPlayer,
	repertoireView,
} from "#/server/repertoire.server";
import { pullPage } from "#/server/sync.server";
import { mistakesForArea, weaknessView } from "#/server/weakness.server";

import { type OpenDeviceStore, openDeviceStore } from "../store/db";
import {
	focusViewOf,
	meViewOf,
	mistakeDrillViewsOf,
	mistakesOf,
	progressViewOf,
	type ReplicaSnapshot,
	repertoireViewOf,
	trainingViewOf,
	weaknessViewOf,
} from "./views";

const NOW = new Date("2026-12-28T12:00:00Z");
const HOUR = 3_600_000;

describe.skipIf(!testDatabaseUrl)("replica parity", () => {
	let t: TestDb;
	let playerId: string;
	let store: OpenDeviceStore;
	let snap: ReplicaSnapshot;

	async function setting(key: SettingKey, value: unknown, madeAt: Date) {
		await appendSetting(t.db, playerId, {
			id: entryId(),
			deviceId: "phone",
			key,
			value,
			madeAt,
		});
	}

	beforeAll(async () => {
		t = await openTestDb("cc_parity");
		const deps = recordingDeps(t.db, () => NOW);
		const p = await seedPlayer(t.db, { username: "alice" });
		playerId = p.playerId;
		await t.db.insert(linkedAccount).values({
			playerId,
			username: "old_alice",
			active: false,
			setAsideAt: new Date("2026-06-01T00:00:00Z"),
			linkedAt: new Date("2026-01-01T00:00:00Z"),
			backfillState: "done",
		});
		await setting(
			"time_zone",
			"Europe/London",
			new Date("2026-01-01T00:00:00Z"),
		);
		await setting("new_limit", 7, new Date("2026-12-01T00:00:00Z"));
		await setting(
			"target_rating.blitz",
			2000,
			new Date("2026-12-01T00:00:00Z"),
		);
		await setting(
			"focus_override",
			"endgame",
			new Date("2026-12-27T00:00:00Z"),
		);

		// 36 Analysed Games over five weeks: both colours and time classes,
		// Missed Wins, and Mistakes in every area with distinct losses.
		const games: string[] = [];
		let loss = 10;
		const nextLoss = () => {
			loss += 0.5;
			return loss;
		};
		for (let i = 0; i < 36; i++) {
			const id = `ag${String(i).padStart(2, "0")}`;
			const mistakes = Array.from({ length: (i % 4) + 1 }, (_, k) => ({
				loss: nextLoss(),
				area: CANDIDATES[(i + k) % CANDIDATES.length] as Candidate,
			}));
			await addAnalysedGame(t.db, playerId, "alice", {
				id,
				endTime: new Date(NOW.getTime() - (i + 1) * 23 * HOUR),
				colour: i % 3 === 0 ? "black" : "white",
				timeClass: i % 5 === 0 ? "rapid" : "blitz",
				rating: 1400 + i * 7,
				flag: {
					peakWin: i % 6 === 0 ? 95 : 60,
					missedWin: i % 6 === 0,
					result: i % 6 === 0 ? "draw" : i % 2 ? "win" : "loss",
				},
				mistakes,
			});
			games.push(id);
		}
		// One Game still in analysis, and two of the Set Aside account.
		await addAnalysedGame(t.db, playerId, "alice", {
			id: "queued",
			endTime: new Date(NOW.getTime() - HOUR),
			analysis: "queued",
		});
		for (const id of ["old1", "old2"]) {
			await addAnalysedGame(t.db, playerId, "old_alice", {
				id,
				endTime: new Date("2026-05-01T12:00:00Z"),
				mistakes: [{ loss: 40, area: "rushed" }],
			});
			games.push(id);
		}
		for (const id of games)
			await addMistakeDrills(t.db, id, new Date(NOW.getTime() - 48 * HOUR));

		// Combination checks: a 3-move line on ag01's first Mistake, a line
		// of one on ag03's; every other Mistake has none yet (004
		// mirror.combination). Each check moves its Game's seq, as the worker does.
		await t.db.insert(combination).values([
			{
				gameId: "ag01",
				ply: 10,
				length: 3,
				tailPv: ["e7e5", "g1f3"],
				nodes: 200_000,
				engineVersion: "test",
			},
			{
				gameId: "ag03",
				ply: 11,
				length: 1,
				tailPv: [],
				nodes: 200_000,
				engineVersion: "test",
			},
		]);
		await t.db.insert(combinationStep).values([
			{
				gameId: "ag01",
				ply: 10,
				step: 3,
				reply: "b8c6",
				fen: "r1bqkbnr/pppppppp/2n5/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 1 2",
				lineMove: "g1f3",
			},
			{
				gameId: "ag01",
				ply: 10,
				step: 2,
				reply: "e7e5",
				fen: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
				lineMove: "d2d4",
			},
		]);
		await t.db.insert(combinationMoveEval).values(
			[
				[2, "g1f3", 30],
				[2, "d2d4", 40],
				[3, "g1f3", 25],
				[3, "a2a3", -10],
			].map(([step, uci, cp]) => ({
				gameId: "ag01",
				ply: 10,
				step: step as number,
				uci: uci as string,
				cp: cp as number,
				mate: null,
				nodes: 100_000,
			})),
		);
		await t.database.client`
			update player_game set seq = nextval('change_seq')
			where game_id in ('ag01', 'ag03')`;

		// Three Games that open 1.e4 make Opening Drills; then an edit.
		for (let i = 0; i < 3; i++) {
			const gameId = await seedGame(t.db, {
				white: "alice",
				black: "opp",
				endTime: new Date(NOW.getTime() - (40 + i) * 24 * HOUR),
			});
			await linkGame(t.db, {
				playerId,
				username: "alice",
				gameId,
				colour: "white",
			});
		}
		await buildForPlayer(deps, playerId);
		await appendRepertoireEdit(t.db, deps.send, playerId, {
			id: entryId(),
			madeAt: new Date(NOW.getTime() - 2 * HOUR).toISOString(),
			deviceId: "tablet",
			payload: {
				colour: "black",
				positionKey: START_KEY,
				op: "add_reply",
				uci: "d2d4",
			},
		});

		await runFocusWeekly(deps, { playerId, backfillDone: true });

		// Puzzle Drills: the first Answer makes each.
		const base = {
			fen: "r6k/pp2r2p/4Rp1Q/3p4/8/1N1P2R1/PqP2bPP/7K b - - 0 24",
			moves: ["f2g3", "e6e7", "b2b1", "b3c1"],
			popularity: 90,
			plays: 1000,
		};
		await t.db.insert(puzzle).values([
			{ ...base, id: "pz1", rating: 1500, themes: ["endgame", "crushing"] },
			{ ...base, id: "pz2", rating: 1550, themes: ["middlegame", "short"] },
			{ ...base, id: "pz3", rating: 1450, themes: ["opening"] },
		]);
		const answered = new Date(NOW.getTime() - 30 * HOUR);
		for (const id of ["pz1", "pz2"])
			await appendAnswer(t.db, playerId, answerEntry(`p:${id}`, answered));

		// Answers to Mistake Drills, two at the same instant (id breaks the tie).
		const tie = new Date(NOW.getTime() - 5 * HOUR);
		await appendAnswer(
			t.db,
			playerId,
			answerEntry("m:ag01:10", tie, { grade: "again" }),
		);
		await appendAnswer(
			t.db,
			playerId,
			answerEntry("m:ag01:10", tie, { grade: "good" }),
		);
		await appendAnswer(
			t.db,
			playerId,
			answerEntry("m:ag02:10", answered, { grade: "hard" }),
		);
		await appendAnswer(t.db, playerId, answerEntry("m:old1:10", answered));
		// A later setting clears the override: latest wins on both sides.
		await setting("focus_override", null, new Date(NOW.getTime() - HOUR));

		// Pull every page into a device store, a few rows at a time.
		store = await openDeviceStore(playerId, { now: () => NOW });
		let q: PullQuery = { cursor: 0, limit: 7 };
		let pages = 0;
		for (;;) {
			const page = await pullPage(t.db, playerId, q);
			await store.applyPull(page);
			pages += 1;
			if (!page.more) break;
			q = {
				cursor: page.cursor,
				limit: 7,
				...(page.pass
					? { passXmin: page.pass.xmin, after: page.pass.after }
					: {}),
			};
			if (pages > 200) throw new Error("pull did not end");
		}
		snap = await store.snapshot();
	});

	afterAll(async () => {
		store?.close();
		await t?.database.drop();
	});

	test("004 offline.full-training: the seed is realistic, with Opening, puzzle and Mistake Drills and Answers", () => {
		expect(snap.games.length).toBeGreaterThanOrEqual(40);
		const kinds = new Set(snap.drills.map((d) => d.kind));
		expect([...kinds].sort()).toEqual(["mistake", "opening", "puzzle"]);
		expect(
			snap.log.filter((e) => e.kind === "answer").length,
		).toBeGreaterThanOrEqual(6);
		expect(snap.weeks.length).toBeGreaterThan(6);
		expect(snap.meta.cursor).toBeGreaterThan(0);
		// The cursor is a transaction watermark, not a seq: seenSeq meets head.
		expect(snap.meta.seenSeq).toBe(snap.meta.head);
	});

	test("004 offline.full-training: meViewOf equals meView", async () => {
		expect(meViewOf(snap)).toEqual(await meView(t.db, playerId));
	});

	test("004 replay.same-everywhere: trainingViewOf equals trainingView, apart from the puzzle pool", async () => {
		const server = await trainingView(t.db, playerId, NOW);
		const device = trainingViewOf(snap, NOW);
		const { puzzles: serverPuzzles, ...serverRest } = server;
		const { puzzles: devicePuzzles, ...deviceRest } = device;
		expect(deviceRest).toEqual(serverRest);
		expect(device.drills.some((d) => d.kind === "opening")).toBe(true);
		// Every puzzle Drill's puzzle is on both sides.
		const drillPuzzles = serverPuzzles.filter((p) =>
			snap.drills.some((d) => d.id === `p:${p.id}`),
		);
		expect(drillPuzzles.length).toBe(2);
		for (const p of drillPuzzles) expect(devicePuzzles).toContainEqual(p);
	});

	test("004 offline.full-training: mistakeDrillViewsOf equals mistakeDrillViews", async () => {
		const ids = snap.drills.map((d) => d.id);
		const device = mistakeDrillViewsOf(snap, ids);
		expect(device.length).toBeGreaterThan(20);
		expect(device).toEqual(await mistakeDrillViews(t.db, playerId, ids));
	});

	test("004 mirror.combination: the device holds each Mistake's Combination checks as the server's view carries them", async () => {
		const ids = ["m:ag01:10", "m:ag03:11", "m:ag02:10"];
		const device = mistakeDrillViewsOf(snap, ids);
		expect(device).toEqual(await mistakeDrillViews(t.db, playerId, ids));
		const byId = new Map(device.map((v) => [v.id, v]));
		expect(byId.get("m:ag01:10")?.combination).toEqual({
			length: 3,
			steps: [
				{
					step: 2,
					reply: "e7e5",
					fen: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
					lineMove: "d2d4",
					moveEvals: [
						{ uci: "d2d4", cp: 40, mate: null },
						{ uci: "g1f3", cp: 30, mate: null },
					],
				},
				{
					step: 3,
					reply: "b8c6",
					fen: "r1bqkbnr/pppppppp/2n5/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 1 2",
					lineMove: "g1f3",
					moveEvals: [
						{ uci: "a2a3", cp: -10, mate: null },
						{ uci: "g1f3", cp: 25, mate: null },
					],
				},
			],
			tailPv: ["e7e5", "g1f3"],
		});
		expect(byId.get("m:ag03:11")?.combination).toEqual({
			length: 1,
			steps: [],
			tailPv: [],
		});
		// combo.checks-pending: no checks, no field, on both sides.
		expect(byId.get("m:ag02:10")).toBeDefined();
		expect("combination" in (byId.get("m:ag02:10") ?? {})).toBe(false);
	});

	test("004 offline.full-training: focusViewOf equals focusView", async () => {
		const device = focusViewOf(snap, NOW);
		expect(device.state).toBe("picked");
		expect(device).toEqual(await focusView(t.db, playerId, NOW));
	});

	test("004 offline.full-training: progressViewOf equals progressView", async () => {
		expect(progressViewOf(snap)).toEqual(await progressView(t.db, playerId));
	});

	test("004 offline.full-training: weaknessViewOf and mistakesOf for every area equal weaknessView and mistakesForArea", async () => {
		expect(weaknessViewOf(snap, NOW)).toEqual(
			await weaknessView(t.db, playerId),
		);
		for (const area of CANDIDATES) {
			const device = mistakesOf(snap, area);
			expect(device.length).toBeGreaterThan(0);
			expect(device).toEqual(await mistakesForArea(t.db, playerId, area));
		}
	});

	test("004 offline.full-training: repertoireViewOf equals repertoireView", async () => {
		const device = repertoireViewOf(snap);
		expect(device.data.edits).toHaveLength(1);
		expect(device).toEqual(await repertoireView(t.db, playerId));
	});
});
