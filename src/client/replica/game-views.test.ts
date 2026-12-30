import { describe, expect, test } from "bun:test";

import { fens } from "#/domain/position";
import type { Candidate } from "#/domain/types";
import { areaCosts } from "#/domain/weakness";
import type {
	DeviceMeta,
	DrillRow,
	GameBundle,
	MistakeWire,
} from "#/lib/sync-types";

import {
	gameListOf,
	gameReportOf,
	gameTrainingOf,
	mistakeDrillViewsOf,
	type ReplicaSnapshot,
	settingsOf,
} from "./views";

const MOVES = [
	"e2e4",
	"e7e5",
	"g1f3",
	"b8c6",
	"f1c4",
	"g8f6",
	"f3g5",
	"d7d5",
	"e4d5",
	"f6d5",
	"g5f7",
	"e8f7",
	"d1f3",
	"f7e6",
];

function mistake(ply: number, over: Partial<MistakeWire> = {}): MistakeWire {
	return {
		ply,
		fen: fens(MOVES)[ply] as string,
		played: MOVES[ply] as string,
		best: "a2a3",
		pv: ["a2a3"],
		winBefore: 60,
		winAfter: 40,
		loss: 20,
		phase: "opening",
		tags: [],
		area: "opening",
		clockLeftCs: null,
		spentCs: null,
		ready: true,
		createdAt: "2026-12-28T00:00:00.000Z",
		moveEvals: [],
		...over,
	};
}

function bundle(
	gameId: string,
	endTime: string,
	over: Partial<GameBundle> = {},
): GameBundle {
	return {
		gameId,
		username: "viktor",
		colour: "white",
		source: "new",
		game: {
			url: `https://www.chess.com/game/live/${gameId}`,
			white: "viktor",
			black: "rival",
			whiteRating: 1500,
			blackRating: 1520,
			timeClass: "blitz",
			timeControl: "180+2",
			endTime,
			whiteResult: "win",
			blackResult: "resigned",
		},
		moves: MOVES,
		analysis: {
			state: "done",
			derivedAt: "2026-12-28T00:00:00.000Z",
			quick: false,
		},
		flag: { peakWin: 80, missedWin: false, result: "win" },
		mistakes: [],
		...over,
	};
}

function drill(gameId: string, ply: number, retired = false): DrillRow {
	return {
		id: `m:${gameId}:${ply}`,
		kind: "mistake",
		source: { kind: "mistake", gameId, ply },
		area: "opening",
		phase: "opening",
		addedAt: "2026-12-28T00:00:00.000Z",
		retiredAt: retired ? "2026-12-29T00:00:00.000Z" : null,
		puzzle: null,
	};
}

function snapshot(over: Partial<ReplicaSnapshot> = {}): ReplicaSnapshot {
	return {
		playerId: "p1",
		meta: {} as DeviceMeta,
		drills: [],
		games: [],
		bases: [],
		weeks: [],
		accounts: [
			{
				username: "viktor",
				active: true,
				linkedAt: "2026-12-01T00:00:00.000Z",
				setAsideAt: null,
				backfillState: "done",
				lastCheckAt: null,
			},
			{
				username: "oldname",
				active: false,
				linkedAt: "2026-11-01T00:00:00.000Z",
				setAsideAt: "2026-12-01T00:00:00.000Z",
				backfillState: "done",
				lastCheckAt: null,
			},
		],
		appSettings: {},
		log: [],
		reserve: [],
		reserveExhausted: [],
		...over,
	};
}

/** `2026-12-<day>` noon, so the order of days is the order of Games. */
const day = (d: number) =>
	`2026-12-${String(d).padStart(2, "0")}T12:00:00.000Z`;

describe("005 Game list and Game Report views", () => {
	test("005 US2.1 list.recent: the newest 20 Games of the active account, newest first, and the total for Show more", () => {
		const games = Array.from({ length: 25 }, (_, i) =>
			bundle(`g${i + 1}`, day(i + 1)),
		);
		const s = snapshot({ games });
		const first = gameListOf(s, 20);
		expect(first.total).toBe(25);
		expect(first.rows.map((r) => r.gameId)).toEqual(
			Array.from({ length: 20 }, (_, i) => `g${25 - i}`),
		);
		expect(
			gameListOf(s, 40)
				.rows.map((r) => r.gameId)
				.slice(20),
		).toEqual(["g5", "g4", "g3", "g2", "g1"]);
	});

	test("005 US2.2 list.row: opponent, the Player's result, time control, date, and Waiting, Analysing, Analysed with its Mistakes, or Failed", () => {
		const s = snapshot({
			games: [
				bundle("waiting", day(1), {
					analysis: { state: "queued", derivedAt: null },
				}),
				bundle("unqueued", day(2), { analysis: null }),
				bundle("running", day(3), {
					analysis: { state: "running", derivedAt: null },
				}),
				bundle("deriving", day(4), {
					analysis: { state: "done", derivedAt: null },
					mistakes: [mistake(10)],
				}),
				bundle("analysed", day(5), {
					colour: "black",
					game: {
						...bundle("x", day(5)).game,
						white: "rival",
						black: "viktor",
						whiteRating: 1610,
						blackRating: 1490,
						whiteResult: "win",
						blackResult: "timeout",
						timeControl: "600",
						timeClass: "rapid",
					},
					mistakes: [mistake(9), mistake(11)],
				}),
				bundle("failed", day(6), {
					analysis: { state: "failed", derivedAt: null },
				}),
			],
		});
		const rows = new Map(gameListOf(s, 20).rows.map((r) => [r.gameId, r]));
		expect(rows.get("waiting")?.state).toBe("waiting");
		expect(rows.get("unqueued")?.state).toBe("waiting");
		expect(rows.get("running")?.state).toBe("analysing");
		expect(rows.get("deriving")).toMatchObject({
			state: "analysing",
			mistakes: 0,
		});
		expect(rows.get("failed")?.state).toBe("failed");
		expect(rows.get("analysed")).toEqual({
			gameId: "analysed",
			opponent: "rival",
			opponentRating: 1610,
			colour: "black",
			result: "loss",
			timeClass: "rapid",
			timeControl: "600",
			endTime: day(5),
			state: "analysed",
			mistakes: 2,
		});
		expect(rows.get("waiting")).toMatchObject({
			opponent: "rival",
			opponentRating: 1520,
			result: "win",
		});
	});

	test("005 US2.5 list.recent: a Set Aside account's Games stay out of the list and the reports", () => {
		const s = snapshot({
			games: [
				bundle("mine", day(1)),
				bundle("old", day(2), { username: "oldname" }),
			],
		});
		expect(gameListOf(s, 20)).toEqual({
			rows: [expect.objectContaining({ gameId: "mine" })],
			total: 1,
		});
		expect(gameReportOf(s, "old")).toBeNull();
		expect(gameReportOf(s, "missing")).toBeNull();
	});

	test("005 US3.1 report.mistakes: the Player's Mistakes in move order, with the move played, the best move and the win chance lost", () => {
		const s = snapshot({
			games: [
				bundle("g", day(1), {
					mistakes: [
						mistake(12, { loss: 31.5, winBefore: 70, winAfter: 38.5 }),
						mistake(4, { best: "d2d3", area: "rushed" }),
						mistake(10),
					],
				}),
			],
		});
		const report = gameReportOf(s, "g");
		expect(report?.moves).toEqual(MOVES);
		expect(report?.url).toBe("https://www.chess.com/game/live/g");
		expect(report?.mistakes.map((m) => m.ply)).toEqual([4, 10, 12]);
		expect(report?.mistakes[0]).toMatchObject({
			ply: 4,
			played: "f1c4",
			best: "d2d3",
			area: "rushed",
			fen: fens(MOVES)[4],
		});
		expect(report?.mistakes[2]).toMatchObject({
			loss: 31.5,
			winBefore: 70,
			winAfter: 38.5,
		});
	});

	test("005 US3.3 report.weakness-summary: this Game's cost per area and the per-Game average over the last 100 Analysed Games, from 10 Games on", () => {
		const area = (i: number): Candidate => (i % 2 ? "opening" : "endgame");
		const games = Array.from({ length: 10 }, (_, i) =>
			bundle(`g${i}`, day(i + 1), {
				mistakes: [mistake(10, { area: area(i), loss: 10 + i })],
			}),
		);
		const nine = snapshot({ games: games.slice(0, 9) });
		const few = gameReportOf(nine, "g8");
		expect(few?.weakness?.games).toBe(9);
		expect(few?.weakness?.average).toBeNull();
		expect(few?.weakness?.game.endgame).toBe(18);
		expect(few?.weakness?.game.opening).toBe(0);

		const ten = snapshot({ games });
		const report = gameReportOf(ten, "g9");
		expect(report?.weakness?.games).toBe(10);
		expect(report?.weakness?.game.opening).toBe(19);
		expect(report?.weakness?.average).toEqual(
			areaCosts({
				games: games.map((g) => ({
					gameId: g.gameId,
					flag: {
						colour: "white",
						peakWin: 80,
						missedWin: false,
						result: "win",
					},
				})),
				mistakes: games.map((g, i) => ({
					gameId: g.gameId,
					loss: 10 + i,
					area: area(i),
				})),
			}),
		);
		expect(report?.weakness?.average?.opening).toBeCloseTo(
			(11 + 13 + 15 + 17 + 19) / 10,
		);
	});

	test("005 US3.3 report.weakness-summary: a Missed Win Game with no Missed Wins Mistake costs its peak win chance minus its result, as the Focus counts it", () => {
		const s = snapshot({
			games: [
				bundle("g", day(1), {
					flag: { peakWin: 90, missedWin: true, result: "draw" },
				}),
			],
		});
		expect(gameReportOf(s, "g")?.weakness?.game.missed_wins).toBe(40);
	});

	test("005 US3.4 report.pending: a Game not yet Analysed shows its moves and its state, with no Mistakes and no summary until it is", () => {
		const s = snapshot({
			games: [
				bundle("g", day(1), {
					analysis: { state: "running", derivedAt: null },
					flag: null,
					mistakes: [mistake(10)],
				}),
				bundle("old", day(2), { moves: undefined }),
			],
		});
		const report = gameReportOf(s, "g");
		expect(report?.row.state).toBe("analysing");
		expect(report?.moves).toEqual(MOVES);
		expect(report?.mistakes).toEqual([]);
		expect(report?.weakness).toBeNull();
		expect(report?.trainIds).toEqual([]);
		// A bundle stored before 005 has no moves until the device pulls it again.
		expect(gameReportOf(s, "old")?.moves).toBeNull();
	});

	test("005 US3.5 report.quick-note: a fast-budget Analysis is quick; a deep one, or one Analysed again deep, is not", () => {
		const s = snapshot({
			games: [
				bundle("fast", day(1), {
					source: "backfill",
					analysis: { state: "done", derivedAt: day(2), quick: true },
				}),
				bundle("deep", day(2), {
					analysis: { state: "done", derivedAt: day(2), quick: false },
				}),
				bundle("before005", day(3), {
					analysis: { state: "done", derivedAt: day(3) },
				}),
			],
		});
		expect(gameReportOf(s, "fast")?.quick).toBe(true);
		expect(gameReportOf(s, "deep")?.quick).toBe(false);
		expect(gameReportOf(s, "before005")?.quick).toBe(false);
	});

	test("005 US3.6 report.no-mistakes: an Analysed Game with no Mistakes has an empty list, no Drills to train, and still its summary", () => {
		const s = snapshot({ games: [bundle("g", day(1))] });
		const report = gameReportOf(s, "g");
		expect(report?.row.state).toBe("analysed");
		expect(report?.mistakes).toEqual([]);
		expect(report?.trainIds).toEqual([]);
		expect(report?.later).toBe(0);
		expect(report?.weakness?.game.opening).toBe(0);
	});

	test("005 US4.1 train.game: every live ready Mistake Drill of the Game, in move order, even across one- and two-digit plies", () => {
		const s = snapshot({
			games: [
				bundle("g", day(2), {
					mistakes: [mistake(12), mistake(5), mistake(9), mistake(3)],
				}),
				bundle("other", day(1), { mistakes: [mistake(4)] }),
			],
			drills: [
				drill("g", 12),
				drill("g", 5),
				drill("g", 9),
				drill("g", 3, true),
				drill("other", 4),
			],
		});
		const report = gameReportOf(s, "g");
		expect(report?.trainIds).toEqual(["m:g:5", "m:g:9", "m:g:12"]);
		// The boards come from the same view the Session uses.
		expect(
			mistakeDrillViewsOf(s, report?.trainIds ?? [])
				.map((v) => v.id)
				.sort(),
		).toEqual(["m:g:12", "m:g:5", "m:g:9"]);
	});

	test("005 US4.1 train.game: the boards to play, in move order, whatever order the Session's view gives them", () => {
		const s = snapshot({
			appSettings: {
				"weakness.rushed_s": { blitz: 2, rapid: 5 },
				"weakness.time_trouble_share": 0.1,
				"weakness.winning_line": 70,
			},
			games: [
				bundle("g", day(1), {
					mistakes: [mistake(12), mistake(5), mistake(9)],
				}),
			],
			drills: [drill("g", 12), drill("g", 5), drill("g", 9)],
		});
		const training = gameTrainingOf(s, "g");
		expect(training?.drills.map((d) => [d.id, d.ply])).toEqual([
			["m:g:5", 5],
			["m:g:9", 9],
			["m:g:12", 12],
		]);
		expect(training?.drills[0]).toMatchObject({
			gameId: "g",
			fen: fens(MOVES)[5],
			played: MOVES[5],
			colour: "white",
		});
		expect(training?.winningLine).toBe(70);
		expect(gameTrainingOf(s, "missing")).toBeNull();
	});

	test("005 US4.5 train.pending-drills: a Mistake whose Drill is not ready yet is left out of training and counted as coming later", () => {
		const s = snapshot({
			games: [
				bundle("g", day(1), {
					mistakes: [
						mistake(5),
						mistake(9, { ready: false }),
						mistake(11, { ready: false }),
					],
				}),
			],
			drills: [drill("g", 5), drill("g", 9)],
		});
		const report = gameReportOf(s, "g");
		expect(report?.mistakes.map((m) => [m.ply, m.ready])).toEqual([
			[5, true],
			[9, false],
			[11, false],
		]);
		expect(report?.trainIds).toEqual(["m:g:5"]);
		expect(report?.later).toBe(2);
	});

	test("005 US5.4 push.default-on: Game notifications are on until the Player turns them off", () => {
		const entry = (id: string, value: string, madeAt: string) => ({
			id,
			v: 2,
			kind: "setting" as const,
			madeAt,
			deviceId: "phone",
			payload: { key: "game_notifications", value },
			state: "sent" as const,
			own: true,
			seq: null,
		});
		expect(settingsOf([]).gameNotifications).toBe(true);
		expect(
			settingsOf([entry("a", "off", "2026-12-28T10:00:00.000Z")])
				.gameNotifications,
		).toBe(false);
		expect(
			settingsOf([
				entry("a", "off", "2026-12-28T10:00:00.000Z"),
				entry("b", "on", "2026-12-28T11:00:00.000Z"),
			]).gameNotifications,
		).toBe(true);
	});
});
