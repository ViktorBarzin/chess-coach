import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Chess } from "chess.js";
import { eq, sql } from "drizzle-orm";

import { CANDIDATE_THEMES, puzzlePhase } from "#/domain/puzzle-themes";
import { replay } from "#/domain/scheduler";
import { PUZZLE_RATING_BAND } from "#/domain/training-types";
import { drill, puzzle } from "#/server/db/schema.server";

import { FIXTURE_ROWS } from "../../scripts/make-puzzle-fixtures";
import { appendAnswer } from "./answers.server";
import { addMistakeDrills, trainingView } from "./drills.server";
import { answerEntry, sessionFrom } from "./drills.server.testing";
import {
	openTestDb,
	recordingDeps,
	seedPlayer,
	type TestDb,
	testDatabaseUrl,
} from "./jobs/testing.server";
import { appendSetting } from "./log.server";
import { addAnalysedGame, addMistake } from "./player.server.testing";
import {
	ensurePuzzles,
	IMPORT_FILTER,
	importPuzzles,
	runPuzzleImport,
} from "./puzzles.server";

const SAMPLE = resolve(
	import.meta.dir,
	"../../test/fixtures/puzzles/sample.csv",
);
const NOW = new Date("2026-12-28T12:00:00Z");
const DAY_MS = 86_400_000;

const csvStream = (text: string) => new Blob([text]).stream();

describe("puzzle fixture", () => {
	const text = readFileSync(SAMPLE, "utf8");

	test("every row has a legal position and a legal solution line, and every Weakness Area theme appears", () => {
		const rows = text.trim().split("\n").slice(1);
		expect(rows.length).toBe(FIXTURE_ROWS);
		const themes = new Set<string>();
		for (const row of rows) {
			const [, fen = "", moves = "", , , , , rowThemes = ""] = row.split(",");
			const chess = new Chess(fen);
			for (const uci of moves.split(" "))
				chess.move({
					from: uci.slice(0, 2),
					to: uci.slice(2, 4),
					...(uci.length > 4 ? { promotion: uci.slice(4) } : {}),
				});
			for (const t of rowThemes.split(" ")) themes.add(t);
		}
		for (const theme of Object.values(CANDIDATE_THEMES).flat())
			expect(themes).toContain(theme);
	});
});

describe.skipIf(!testDatabaseUrl)("puzzles.server", () => {
	let t: TestDb;
	beforeEach(async () => {
		t = await openTestDb("cc_puzzles");
	});
	afterEach(async () => {
		await t?.database.drop();
	});

	const importSample = () =>
		importPuzzles(t.db, csvStream(readFileSync(SAMPLE, "utf8")));

	test("puzzle.source: the import keeps Popularity >= 80, NbPlays >= 500 and ratings 600 to 2,800, and a rerun changes nothing", async () => {
		expect(await importSample()).toEqual({ read: 1000, kept: 840 });
		const [stats] = await t.db.execute<{
			n: number;
			min_rating: number;
			max_rating: number;
			min_pop: number;
			min_plays: number;
		}>(sql`select count(*)::int as n, min(rating) as min_rating, max(rating) as max_rating,
			min(popularity) as min_pop, min(plays) as min_plays from puzzle`);
		expect(stats).toEqual({
			n: 840,
			min_rating: IMPORT_FILTER.minRating,
			max_rating: IMPORT_FILTER.maxRating,
			min_pop: IMPORT_FILTER.minPopularity,
			min_plays: IMPORT_FILTER.minPlays,
		});
		const [one] = await t.db
			.select()
			.from(puzzle)
			.where(eq(puzzle.id, "F0004"));
		const line = readFileSync(SAMPLE, "utf8").split("\n")[5]?.split(",") ?? [];
		expect(one).toMatchObject({
			fen: line[1],
			moves: line[2]?.split(" "),
			rating: Number(line[3]),
			themes: line[7]?.split(" "),
		});

		expect(await importSample()).toEqual({ read: 1000, kept: 840 });
		const [again] = await t.db.execute<{ n: number }>(
			sql`select count(*)::int as n from puzzle`,
		);
		expect(again?.n).toBe(840);
	});

	test("puzzle.source: lines split across stream chunks and CRLF line ends import the same", async () => {
		const text = readFileSync(SAMPLE, "utf8").replaceAll("\n", "\r\n");
		const bytes = new TextEncoder().encode(text);
		const chunks = new ReadableStream<Uint8Array>({
			start(controller) {
				for (let i = 0; i < bytes.length; i += 777)
					controller.enqueue(bytes.slice(i, i + 777));
				controller.close();
			},
		});
		expect(await importPuzzles(t.db, chunks)).toEqual({
			read: 1000,
			kept: 840,
		});
	});

	test("puzzle.source: the job fetches a .csv.zst and decompresses it as it streams", async () => {
		const compressed = Bun.zstdCompressSync(readFileSync(SAMPLE));
		const server = Bun.serve({
			port: 0,
			hostname: "127.0.0.1",
			fetch: (req) =>
				new URL(req.url).pathname === "/lichess_db_puzzle.csv.zst"
					? new Response(new Uint8Array(compressed))
					: new Response("not found", { status: 404 }),
		});
		try {
			const base = `http://127.0.0.1:${server.port}`;
			await runPuzzleImport(recordingDeps(t.db), {
				url: `${base}/lichess_db_puzzle.csv.zst`,
			});
			const [n] = await t.db.execute<{ n: number }>(
				sql`select count(*)::int as n from puzzle`,
			);
			expect(n?.n).toBe(840);
			await expect(
				runPuzzleImport(recordingDeps(t.db), {
					url: `${base}/missing.csv.zst`,
				}),
			).rejects.toThrow("404");
		} finally {
			server.stop(true);
		}
	});

	test("ensurePuzzles queues the first import only while the table is empty", async () => {
		const empty = recordingDeps(t.db);
		await ensurePuzzles(empty);
		expect(empty.sent.map((s) => s.queue)).toEqual(["puzzles-import"]);
		await importSample();
		const filled = recordingDeps(t.db);
		await ensurePuzzles(filled);
		expect(filled.sent).toEqual([]);
	});

	/** A Player rated 1500 in blitz with endgame Focus and `own` new endgame Mistake Drills. */
	async function endgamePlayer(own: number) {
		const p = await seedPlayer(t.db, { username: "eve" });
		await addAnalysedGame(t.db, p.playerId, "eve", {
			id: "eve-g",
			endTime: new Date("2026-12-20T12:00:00Z"),
			rating: 1500,
		});
		for (let i = 0; i < own; i += 1)
			await addMistake(t.db, {
				gameId: "eve-g",
				ply: 10 + 2 * i,
				colour: "white",
				loss: 30,
				area: "endgame",
				phase: "endgame",
			});
		await addMistakeDrills(t.db, "eve-g", NOW);
		await appendSetting(t.db, p.playerId, {
			id: "00000000-0000-4000-8000-0000000000ff",
			key: "focus_override",
			value: "endgame",
			madeAt: NOW,
			deviceId: "phone",
		});
		return p;
	}

	test("002 US3.1 puzzle.match: once own new endgame Mistake Drills run out, the Session adds endgame puzzles within 150 points", async () => {
		await importSample();
		const p = await endgamePlayer(2);
		const view = await trainingView(t.db, p.playerId, NOW);
		expect(view.focus).toBe("endgame");
		expect(view.rating).toBe(1500);

		const session = sessionFrom(view, p.playerId, NOW);
		const ids = session.items.map((i) => i.drillId);
		const own = ids.filter((id) => id.startsWith("m:"));
		const puzzles = ids.filter((id) => id.startsWith("p:"));
		expect(own.sort()).toEqual(["m:eve-g:10", "m:eve-g:12"]);
		expect(puzzles.length).toBeGreaterThan(0);
		// puzzle.top-up-only: every own Mistake Drill comes before any puzzle.
		const lastOwn = Math.max(...own.map((id) => ids.indexOf(id)));
		expect(Math.min(...puzzles.map((id) => ids.indexOf(id)))).toBeGreaterThan(
			lastOwn,
		);
		const byId = new Map(view.puzzles.map((pz) => [`p:${pz.id}`, pz]));
		for (const id of puzzles) {
			const pz = byId.get(id);
			expect(
				pz?.themes.some((th) => CANDIDATE_THEMES.endgame.includes(th)),
			).toBe(true);
			expect(Math.abs((pz?.rating ?? 0) - view.rating)).toBeLessThanOrEqual(
				PUZZLE_RATING_BAND,
			);
		}
	});

	test("002 US3.1 puzzle.top-up-only: while own new endgame Mistake Drills fill the Session, no puzzle is added", async () => {
		await importSample();
		const p = await endgamePlayer(40);
		const view = await trainingView(t.db, p.playerId, NOW);
		const ids = sessionFrom(view, p.playerId, NOW).items.map((i) => i.drillId);
		expect(ids.length).toBeGreaterThan(0);
		expect(ids.filter((id) => id.startsWith("p:"))).toEqual([]);
	});

	test("002 US3.2 answer.records: a puzzle's Answer is recorded and creates its Puzzle Drill", async () => {
		await importSample();
		const p = await endgamePlayer(0);
		const view = await trainingView(t.db, p.playerId, NOW);
		const pz = view.puzzles[0];
		if (!pz) throw new Error("no puzzle in the pool");
		const entry = answerEntry(`p:${pz.id}`, NOW, {
			moves: pz.moves.filter((_, i) => i % 2 === 1),
		});
		expect(await appendAnswer(t.db, p.playerId, entry)).toEqual({
			stored: true,
		});

		const [row] = await t.db
			.select()
			.from(drill)
			.where(eq(drill.id, `p:${pz.id}`));
		expect(row).toMatchObject({
			playerId: p.playerId,
			kind: "puzzle",
			source: { kind: "puzzle", puzzleId: pz.id },
			area: null,
			phase: puzzlePhase(pz.themes),
			addedAt: NOW,
			retiredAt: null,
		});
		const after = await trainingView(t.db, p.playerId, NOW);
		expect(after.drills.find((d) => d.id === `p:${pz.id}`)).toMatchObject({
			kind: "puzzle",
			gameEndTime: null,
		});
		expect(after.answers.map((a) => a.drillId)).toEqual([`p:${pz.id}`]);
		expect(after.puzzles.find((x) => x.id === pz.id)).toEqual(pz);

		// A second Answer keeps the one drill row.
		await appendAnswer(
			t.db,
			p.playerId,
			answerEntry(`p:${pz.id}`, new Date(NOW.getTime() + 60_000)),
		);
		expect(
			(
				await t.db.select().from(drill).where(eq(drill.playerId, p.playerId))
			).filter((d) => d.kind === "puzzle").length,
		).toBe(1);
	});

	test("session.contents: puzzles answered today keep their place in today's pool, so answering never reshuffles the Session", async () => {
		await importSample();
		// More puzzles in the band than the pool takes, so a freed slot would refill.
		const [base] = await t.db
			.select()
			.from(puzzle)
			.where(sql`abs(${puzzle.rating} - 1500) <= 50`)
			.limit(1);
		if (!base) throw new Error("no puzzle near 1500 in the fixture");
		await t.db.insert(puzzle).values(
			Array.from({ length: 200 }, (_, i) => ({
				...base,
				rating: 1500,
				id: `zz${String(i).padStart(3, "0")}`,
			})),
		);
		const p = await endgamePlayer(0);
		const ids = (v: { puzzles: { id: string }[] }) =>
			v.puzzles.map((pz) => pz.id).sort();
		const first = await trainingView(t.db, p.playerId, NOW);
		for (const pz of first.puzzles)
			await appendAnswer(t.db, p.playerId, answerEntry(`p:${pz.id}`, NOW));

		const later = new Date(NOW.getTime() + 60_000);
		expect(ids(await trainingView(t.db, p.playerId, later))).toEqual(
			ids(first),
		);
		// The next day they are seen, so the pool moves on to new puzzles.
		const tomorrow = await trainingView(
			t.db,
			p.playerId,
			new Date(NOW.getTime() + DAY_MS),
		);
		const seen = new Set(ids(first));
		expect(
			tomorrow.puzzles.filter(
				(pz) =>
					seen.has(pz.id) &&
					!tomorrow.drills.some((d) => d.id === `p:${pz.id}`),
			),
		).toEqual([]);
		expect(tomorrow.puzzles.some((pz) => !seen.has(pz.id))).toBe(true);
	});

	test("002 US3.3 puzzle.never-new-twice: an answered puzzle is scheduled like any Drill and never offered as new again", async () => {
		await importSample();
		const p = await endgamePlayer(0);
		const first = await trainingView(t.db, p.playerId, NOW);
		const today = sessionFrom(first, p.playerId, NOW);
		const picked = today.items.find((i) => i.drillId.startsWith("p:"));
		if (!picked) throw new Error("no Puzzle Drill in the first Session");
		await appendAnswer(t.db, p.playerId, answerEntry(picked.drillId, NOW));

		const view = await trainingView(t.db, p.playerId, NOW);
		const answers = view.answers.filter((a) => a.drillId === picked.drillId);
		const due = replay(answers).due;
		expect(due.getTime()).toBeGreaterThan(NOW.getTime());
		// Only the pool part of `puzzles` may be added as new: the answered one is not in it.
		const unseen = view.puzzles.filter(
			(pz) => !view.drills.some((d) => d.id === `p:${pz.id}`),
		);
		expect(unseen.map((pz) => `p:${pz.id}`)).not.toContain(picked.drillId);

		let scheduled = false;
		for (let day = 1; day <= 40 && !scheduled; day += 1) {
			const at = new Date(NOW.getTime() + day * DAY_MS);
			const later = await trainingView(t.db, p.playerId, at);
			const items = sessionFrom(later, p.playerId, at).items.filter(
				(i) => i.drillId === picked.drillId,
			);
			for (const item of items) expect(item.reason).toBe("due");
			if (at.getTime() >= due.getTime() + DAY_MS)
				expect(items.map((i) => i.reason)).toEqual(["due"]);
			scheduled = items.length > 0;
		}
		expect(scheduled).toBe(true);
	});
});
