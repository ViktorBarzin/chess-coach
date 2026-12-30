/**
 * A Player shaped like a real one after a full Backfill, for the spec 004
 * e2e runs and specs/004-offline/quickstart.md: 300 Analysed Games of seeded
 * legal play, hundreds of ready Mistakes and their Mistake Drills across
 * every Weakness Area candidate, Missed Wins whose play-out works, a
 * weakness_week history with a picked Focus, both Repertoire trees with their
 * Opening Drills, the 1,000 puzzles of test/fixtures/puzzles/sample.csv, and
 * an Answer history spread over past days with some Drills due today.
 *
 *   DATABASE_URL=... bun scripts/seed-offline.ts [--player fixture] [--username seedplayer]
 *     [--games 300] [--mistakes 4] [--focus missed_wins] [--answers 400]
 *
 * Modelled on scripts/seed-training.ts (Games, Mistakes and move scores) and
 * scripts/seed-repertoire.ts (the Repertoire build against in-process fakes).
 * Fakes only: never calls chess.com or lichess. A second run with the same
 * options adds nothing but the Answer history and the Focus pick again.
 *
 * Move scores follow the Solve rules: the best move is the position's top
 * score, a second move is within 5 points of it (a Hard Solve), and the move
 * played lost 10 or more points. Every 50th Game, the newest first, is a
 * Missed Win: after 1.e4 e5 2.Nf3 Qg5 the Player (White) played 3.Nc3
 * instead of 3.Nxg5, which wins the queen. Solving it with Nxg5 starts the
 * Missed Wins play-out, which the device engine plays to a win at once.
 * Every Mistake has a `combination` row of length 1, so its Drill asks for
 * the first move only and no Combination check is queued for it.
 */
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import type { SQL } from "bun";
import { Chess } from "chess.js";
import { and, eq, inArray } from "drizzle-orm";

import { positionKey } from "#/domain/position-key";
import type { BaseTree } from "#/domain/repertoire-types";
import {
	CANDIDATES,
	type Candidate,
	type Colour,
	type Outcome,
	type Phase,
	type Tag,
} from "#/domain/types";
import { weekStart } from "#/domain/week";
import { winChance } from "#/domain/win-chance";
import { thresholds } from "#/server/app-settings.server";
import * as schema from "#/server/db/schema.server";
import type { Db, Tx } from "#/server/db.server";
import { addMistakeDrills } from "#/server/drills.server";
import { ExplorerGate, runExplorerJob } from "#/server/explorer.server";
import { runFocusWeekly } from "#/server/focus.server";
import type {
	JobDeps,
	JobPayloads,
	QueueName,
} from "#/server/jobs/queues.server";
import { currentSettings } from "#/server/log.server";
import { importPuzzles } from "#/server/puzzles.server";
import { buildForPlayer } from "#/server/repertoire.server";

import { drain } from "./fake-engine";
import { startFakeExplorer } from "./fake-explorer";

export interface SeedOfflineOptions {
	/** The Player id, the OIDC `sub`. */
	playerId: string;
	/** The chess.com username the Games are of, lowercase. */
	username: string;
	/** Analysed Games; default 300, the Backfill size. */
	games?: number;
	/** Ready Mistakes per Game, so the Player has hundreds of Mistake Drills. */
	mistakesPerGame?: number;
	/** The current week's picked Focus; null leaves the computed pick. */
	focus?: Candidate | null;
	/** Answers over past days, some leaving Drills due today. */
	answers?: number;
	/**
	 * Import the 1,000 sample puzzles; default true. The puzzle table is
	 * shared by every Player of the database, so a seed that does not need
	 * them leaves it alone: e2e specs that train on the hand-made puzzles of
	 * e2e/fixtures/puzzles.csv find them in the Session only while the pool
	 * holds few others.
	 */
	puzzles?: boolean;
}

export interface SeededOfflinePlayer {
	playerId: string;
	username: string;
	gameIds: string[];
	mistakes: number;
	mistakeDrillIds: string[];
	/** Mistake Drills of the Missed Win position, none answered. */
	missedWinDrillIds: string[];
	openingDrillIds: string[];
	/** The Player's move after 1.e4 e5 in their White tree. */
	whiteMoveAfterE4E5: string | null;
	answers: number;
	focus: Candidate | null;
	puzzles: { read: number; kept: number };
}

const PLIES = 64;
const DAY_MS = 86_400_000;
/** Never sent anywhere but the in-process fake explorer. */
const FAKE_TOKEN = "seed-fake-token";
const MAX_ROUNDS = 12;
/** Every this many Games, from the newest, is a Missed Win. */
const MISSED_WIN_EVERY = 50;
/** Plies with a position_eval besides the Mistakes: the Repertoire depth, 12 moves each. */
const OPENING_EVAL_PLIES = 26;
/** 1.e4 e5 2.Nf3 Qg5, White to move: 3.Nxg5 wins the queen. */
const MISSED_WIN_LINE = ["e2e4", "e7e5", "g1f3", "d8g5"];
const MISSED_WIN_BEST = "f3g5";
const MISSED_WIN_PLAYED = "b1c3";

/** The openings the Player repeats, so the Repertoire has lines to build. */
const WHITE_BOOK = [
	["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "g8f6"],
	["e2e4", "c7c5", "g1f3", "d7d6", "d2d4", "c5d4"],
	["e2e4", "e7e6", "d2d4", "d7d5", "b1c3", "g8f6"],
	["e2e4", "e7e5", "g1f3", "b8c6", "f1b5", "a7a6"],
];
const BLACK_BOOK = [
	["e2e4", "e7e5", "g1f3", "b8c6", "f1b5", "a7a6"],
	["d2d4", "d7d5", "c2c4", "e7e6", "b1c3", "g8f6"],
	["g1f3", "d7d5", "d2d4", "g8f6", "c2c4", "e7e6"],
	["e2e4", "e7e5", "f1c4", "g8f6", "d2d3", "f8c5"],
];

/** mulberry32: a small seeded generator, so each run writes the same Games. */
function rng(seed: number): () => number {
	let a = seed;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const uci = (m: { from: string; to: string; promotion?: string }) =>
	m.from + m.to + (m.promotion ?? "");

function play(chess: Chess, move: string): void {
	chess.move({
		from: move.slice(0, 2),
		to: move.slice(2, 4),
		promotion: move[4],
	});
}

/** The book prefix, then random legal play; stops early at a game end. */
function playGame(
	prefix: readonly string[],
	random: () => number,
): { fens: string[]; moves: string[] } {
	const chess = new Chess();
	const fens: string[] = [];
	const moves: string[] = [];
	while (moves.length < PLIES && !chess.isGameOver()) {
		const book = prefix[moves.length];
		const legal = chess.moves({ verbose: true }).map(uci);
		const move = book ?? legal[Math.floor(random() * legal.length)];
		if (!move) break;
		fens.push(chess.fen());
		moves.push(move);
		play(chess, move);
	}
	return { fens, moves };
}

function phaseOf(ply: number): Phase {
	if (ply < 24) return "opening";
	if (ply < 50) return "middlegame";
	return "endgame";
}

/** The candidate a Mistake counts toward, with its tags and clock, by its index. */
function areaOf(
	k: number,
	phase: Phase,
): {
	area: Candidate;
	tags: Tag[];
	clockLeftCs: number | null;
	spentCs: number | null;
} {
	if (k % 5 === 3)
		return {
			area: "rushed",
			tags: ["rushed"],
			clockLeftCs: 14_000,
			spentCs: 60,
		};
	if (k % 7 === 5)
		return {
			area: "time_trouble",
			tags: ["time_trouble"],
			clockLeftCs: 900,
			spentCs: 450,
		};
	return { area: phase, tags: [], clockLeftCs: 9_000, spentCs: 700 };
}

const RESULTS: Record<Outcome, { own: string; other: string }> = {
	win: { own: "win", other: "resigned" },
	loss: { own: "resigned", other: "win" },
	draw: { own: "agreed", other: "agreed" },
};

interface GameSpec {
	playerId: string;
	username: string;
	/** 0 is the newest. */
	index: number;
	endTime: Date;
	mistakesPerGame: number;
	/** The running Mistake count, for the area cycle. */
	firstMistake: number;
}

/**
 * One Analysed Game of the Player, as import, the engine and derive leave
 * it: game, analysis, player_game, position_eval for every ply, game_flag
 * for both sides, ready Mistakes with their move_eval rows, and the Mistake
 * Drills. Returns the Mistakes written.
 */
async function seedGame(
	db: Db,
	s: GameSpec,
): Promise<{ id: string; mistakes: number; missedWin: boolean }> {
	// One transaction: a ready Mistake committed before its Combination row
	// would be queued by derive's backlog (001 queue.combination-backlog),
	// and the engine's Combination would replace the seeded one-move check.
	return db.transaction((tx) => seedGameIn(tx, s));
}

async function seedGameIn(
	db: Tx,
	s: GameSpec,
): Promise<{ id: string; mistakes: number; missedWin: boolean }> {
	const g = s.index;
	const random = rng(
		Number(BigInt(Bun.hash(`${s.username}:${g}`)) % 1_000_000n),
	);
	const missedWin = g % MISSED_WIN_EVERY === 1;
	const colour: Colour = missedWin || g % 2 === 0 ? "white" : "black";
	const book = colour === "white" ? WHITE_BOOK : BLACK_BOOK;
	const prefix = missedWin
		? [...MISSED_WIN_LINE, MISSED_WIN_PLAYED]
		: (book[Math.floor(g / 2) % book.length] as string[]);
	const { fens, moves } = playGame(prefix, random);
	const id = `${s.playerId.slice(0, 12)}-off-${g}`;
	const opponent = `rival${g % 9}`;
	const outcome: Outcome = missedWin
		? "loss"
		: ((["win", "loss", "draw", "win", "loss"] as const)[g % 5] ?? "win");
	const own = RESULTS[outcome].own;
	const other = RESULTS[outcome].other;
	// The Player's rating climbs toward today, 1350 to 1550.
	const rating = 1550 - Math.round((g * 200) / 300) + Math.floor(random() * 20);
	const timeClass = g % 3 === 2 ? "rapid" : "blitz";
	await db
		.insert(schema.game)
		.values({
			id,
			url: `https://www.chess.com/game/live/${id}`,
			white: colour === "white" ? s.username : opponent,
			black: colour === "black" ? s.username : opponent,
			whiteRating: colour === "white" ? rating : 1500,
			blackRating: colour === "black" ? rating : 1500,
			timeClass,
			timeControl: timeClass === "rapid" ? "600" : "180",
			endTime: s.endTime,
			whiteResult: colour === "white" ? own : other,
			blackResult: colour === "black" ? own : other,
			moves,
			clocksCs: null,
			pgn: "",
		})
		.onConflictDoNothing();
	await db
		.insert(schema.analysis)
		.values({
			gameId: id,
			state: "done",
			nodes: 100_000,
			engineVersion: "seed",
			finishedAt: s.endTime,
			derivedAt: s.endTime,
			// Backfill Games are searched at the fast budget (005 `report.quick-note`).
			budget: "fast",
		})
		.onConflictDoNothing();
	await db
		.insert(schema.playerGame)
		.values({
			playerId: s.playerId,
			gameId: id,
			username: s.username,
			colour,
			source: "backfill",
		})
		.onConflictDoNothing();

	const pov = colour === "white" ? 1 : -1;
	const opp: Colour = colour === "white" ? "black" : "white";
	type Planned = {
		ply: number;
		best: string;
		second: string | null;
		played: string;
		bestCp: number;
		playedCp: number;
		phase: Phase;
		area: ReturnType<typeof areaOf>;
		missed: boolean;
	};
	const planned: Planned[] = [];
	if (missedWin) {
		planned.push({
			ply: MISSED_WIN_LINE.length,
			best: MISSED_WIN_BEST,
			second: null,
			played: MISSED_WIN_PLAYED,
			bestCp: 900,
			playedCp: 20,
			phase: "opening",
			area: {
				area: "missed_wins",
				tags: ["missed_win"],
				clockLeftCs: 15_000,
				spentCs: 900,
			},
			missed: true,
		});
	}
	// The Player's own plies after the book, spread over the Game.
	const ownPlies = moves
		.map((_, ply) => ply)
		.filter((ply) => (ply % 2 === 0) === (colour === "white") && ply >= 12);
	const step = Math.max(1, Math.floor(ownPlies.length / s.mistakesPerGame));
	for (let k = 0; k < s.mistakesPerGame; k++) {
		const ply = ownPlies[k * step];
		if (ply === undefined) break;
		const fen = fens[ply] as string;
		const played = moves[ply] as string;
		const others = new Chess(fen)
			.moves({ verbose: true })
			.map(uci)
			.filter((m) => m !== played);
		const [best, second] = others;
		if (!best) continue;
		const phase = phaseOf(ply);
		planned.push({
			ply,
			best,
			second: second ?? null,
			played,
			bestCp: 80,
			playedCp: -250,
			phase,
			area: areaOf(s.firstMistake + k, phase),
			missed: false,
		});
	}

	// The engine's evaluation of the opening plies the Repertoire build
	// reads, where the move played is the best and its line is the Game's,
	// then each Mistake position with its own best move and line. Made from
	// the moves alone: chess.js move generation for every ply of 300 Games
	// takes minutes on a loaded machine.
	type EvalRow = {
		ply: number;
		cp: number;
		mate: null;
		best: string;
		pv: string[];
	};
	const evals = new Map<number, EvalRow>();
	for (let ply = 0; ply < Math.min(moves.length, OPENING_EVAL_PLIES); ply++)
		evals.set(ply, {
			ply,
			cp: 20,
			mate: null,
			best: moves[ply] as string,
			pv: moves.slice(ply, ply + 6),
		});
	for (const p of planned) {
		const line = new Chess(fens[p.ply] as string);
		const pv = [p.best];
		play(line, p.best);
		for (let i = 0; i < 5 && !line.isGameOver(); i++) {
			const next = line.moves({ verbose: true })[0];
			if (!next) break;
			pv.push(uci(next));
			line.move(next);
		}
		evals.set(p.ply, {
			ply: p.ply,
			cp: pov * p.bestCp,
			mate: null,
			best: p.best,
			pv,
		});
	}
	await db
		.insert(schema.positionEval)
		.values([...evals.values()].map((e) => ({ gameId: id, ...e })))
		.onConflictDoNothing();

	let peakWin = 55;
	for (const p of planned) {
		const fen = fens[p.ply] as string;
		const legal = new Chess(fen).moves({ verbose: true }).map(uci);
		// Scores from the Player's side, then stored from White's side.
		const ownCp = (m: string): number =>
			m === p.best
				? p.bestCp
				: m === p.second
					? p.bestCp - 15
					: m === p.played
						? p.playedCp
						: Math.min(p.playedCp + 40, -60) - Math.floor(random() * 120);
		await db
			.insert(schema.moveEval)
			.values(
				legal.map((m) => ({
					gameId: id,
					ply: p.ply,
					uci: m,
					cp: pov * ownCp(m),
					mate: null,
					nodes: 100_000,
				})),
			)
			.onConflictDoNothing();
		const score = (m: string) => ({ cp: pov * ownCp(m), mate: null });
		const winBefore = winChance(score(p.best), colour, opp);
		const winAfter = winChance(score(p.played), colour, opp);
		if (p.missed) peakWin = Math.max(peakWin, winBefore);
		await db
			.insert(schema.mistake)
			.values({
				gameId: id,
				ply: p.ply,
				colour,
				fen,
				played: p.played,
				best: p.best,
				winBefore,
				winAfter,
				loss: winBefore - winAfter,
				phase: p.phase,
				tags: p.area.tags,
				area: p.area.area,
				clockLeftCs: p.area.clockLeftCs,
				spentCs: p.area.spentCs,
				ready: true,
			})
			.onConflictDoNothing();
	}
	// Each Mistake's Combination checks ended after the first move, so its
	// Drill asks for one move and the derive sweep queues no backlog check
	// (001 queue.combination-backlog).
	if (planned.length > 0)
		await db
			.insert(schema.combination)
			.values(
				planned.map((p) => ({
					gameId: id,
					ply: p.ply,
					length: 1,
					tailPv: evals.get(p.ply)?.pv.slice(1) ?? [],
					nodes: 100_000,
					engineVersion: "seed",
				})),
			)
			.onConflictDoNothing();
	const flagOf = (o: Outcome): Outcome =>
		o === "win" ? "loss" : o === "loss" ? "win" : "draw";
	await db
		.insert(schema.gameFlag)
		.values([
			{
				gameId: id,
				colour,
				peakWin,
				missedWin,
				result: outcome,
			},
			{
				gameId: id,
				colour: opp,
				peakWin: 55,
				missedWin: false,
				result: flagOf(outcome),
			},
		])
		.onConflictDoNothing();
	await addMistakeDrills(db, id, s.endTime);
	return { id, mistakes: planned.length, missedWin };
}

/**
 * One more Analysed Game of the Player, newer than every seeded one, as if
 * the import and the engine had just finished it. Returns its id.
 */
export async function seedNewGame(
	db: Db,
	o: { playerId: string; username: string; index: number },
): Promise<string> {
	const { id } = await seedGame(db, {
		playerId: o.playerId,
		username: o.username,
		index: o.index,
		endTime: new Date(),
		mistakesPerGame: 4,
		firstMistake: o.index * 4,
	});
	return id;
}

/** Build both Repertoire trees against the in-process fake explorer and the fake engine. */
async function buildRepertoire(db: Db, playerId: string): Promise<void> {
	process.env.LICHESS_TOKEN ??= FAKE_TOKEN;
	const token = process.env.LICHESS_TOKEN;
	const client = (db as unknown as { $client: SQL }).$client;
	const explorer = await startFakeExplorer({ token });
	const gate = new ExplorerGate();
	let queued: { queue: QueueName; data: unknown }[] = [];
	const deps: JobDeps = {
		db,
		now: () => new Date(),
		send: async (queue, data) => {
			queued.push({ queue, data });
		},
	};
	try {
		for (let round = 0; round < MAX_ROUNDS; round++) {
			queued = [];
			const { changed } = await buildForPlayer(deps, playerId);
			const asks = queued.filter((q) => q.queue === "explorer");
			for (const ask of asks)
				await runExplorerJob(deps, ask.data as JobPayloads["explorer"], {
					fetch,
					token: () => token,
					baseUrl: () => explorer.url,
					sleep: async () => {},
					gate,
				});
			let evaluated = await drain(client);
			// Another fake engine (the e2e stack's) may hold a position job.
			for (let i = 0; i < 300 && (await positionJobsOpen(client)); i++) {
				await Bun.sleep(100);
				evaluated += await drain(client);
			}
			if (!changed && asks.length === 0 && evaluated === 0) break;
		}
	} finally {
		await explorer.stop();
	}
}

async function positionJobsOpen(client: SQL): Promise<boolean> {
	const rows = await client`
		select 1 from engine_job
		where kind = 'position' and status in ('queued', 'running') limit 1`;
	return rows.length > 0;
}

/** The current week's pick set to `focus`, the other candidates not picked. */
export async function pickFocus(
	db: Db,
	playerId: string,
	focus: Candidate,
	now: Date,
): Promise<void> {
	const { timeZone } = await currentSettings(db, playerId);
	const week = weekStart(now, timeZone).date;
	const used = await thresholds(db);
	const rows = await db
		.select({ candidate: schema.weaknessWeek.candidate })
		.from(schema.weaknessWeek)
		.where(
			and(
				eq(schema.weaknessWeek.playerId, playerId),
				eq(schema.weaknessWeek.weekStart, week),
			),
		);
	if (rows.length === 0) {
		await db.insert(schema.weaknessWeek).values(
			CANDIDATES.map((candidate) => ({
				playerId,
				weekStart: week,
				candidate,
				cost: candidate === focus ? 12 : 4,
				games: 100,
				thresholds: used,
				picked: candidate === focus,
			})),
		);
		return;
	}
	for (const { candidate } of rows)
		await db
			.update(schema.weaknessWeek)
			.set({ picked: candidate === focus })
			.where(
				and(
					eq(schema.weaknessWeek.playerId, playerId),
					eq(schema.weaknessWeek.weekStart, week),
					eq(schema.weaknessWeek.candidate, candidate),
				),
			);
}

/**
 * Answers in sittings of 10, 40 s apart, one sitting a day going back from
 * yesterday. Each Answer is to the next Mistake Drill in a stride, so older
 * Good Answers leave their Drills due today and recent ones do not.
 */
async function seedAnswers(
	db: Db,
	playerId: string,
	drillIds: readonly string[],
	count: number,
	now: Date,
): Promise<number> {
	if (drillIds.length === 0 || count === 0) return 0;
	const grades = ["good", "good", "hard", "good", "again"] as const;
	const values = [];
	for (let i = 0; i < count; i++) {
		const day = 1 + Math.floor(i / 10);
		const madeAt = new Date(
			now.getTime() - day * DAY_MS - 3 * 3600_000 + (i % 10) * 40_000,
		);
		const grade = grades[i % grades.length] ?? "good";
		values.push({
			id: crypto.randomUUID(),
			playerId,
			kind: "answer",
			madeAt,
			deviceId: "seed",
			payload: {
				drillId: drillIds[(i * 7) % drillIds.length] as string,
				moves: [],
				ms: 4_000 + (i % 9) * 1_000,
				solved: grade !== "again",
				grade,
				rule: "none" as const,
			},
		});
	}
	for (let i = 0; i < values.length; i += 500)
		await db.insert(schema.logEntry).values(values.slice(i, i + 500));
	return values.length;
}

export async function seedOfflinePlayer(
	db: Db,
	o: SeedOfflineOptions,
): Promise<SeededOfflinePlayer> {
	const games = o.games ?? 300;
	const mistakesPerGame = o.mistakesPerGame ?? 4;
	const focus = o.focus ?? null;
	const now = new Date();
	await db
		.insert(schema.player)
		.values({ id: o.playerId })
		.onConflictDoNothing();
	await db
		.insert(schema.linkedAccount)
		.values({
			playerId: o.playerId,
			username: o.username,
			active: true,
			backfillTotal: games,
			backfillState: "done",
			lastCheckAt: now,
		})
		.onConflictDoNothing();

	const gameIds: string[] = [];
	let mistakes = 0;
	for (let g = 0; g < games; g++) {
		const seeded = await seedGame(db, {
			playerId: o.playerId,
			username: o.username,
			index: g + 1,
			// One Game every 26 hours back from an hour ago.
			endTime: new Date(now.getTime() - 3600_000 - g * 26 * 3600_000),
			mistakesPerGame,
			firstMistake: mistakes,
		});
		gameIds.push(seeded.id);
		mistakes += seeded.mistakes;
	}

	const puzzles =
		o.puzzles === false
			? { read: 0, kept: 0 }
			: await importPuzzles(
					db,
					Bun.file(
						resolve(import.meta.dir, "../test/fixtures/puzzles/sample.csv"),
					).stream(),
				);
	await buildRepertoire(db, o.playerId);

	// Every week the Games span, as a Backfill's end writes them, then the pick.
	await runFocusWeekly(
		{ db, now: () => now, send: async () => {} },
		{ playerId: o.playerId, backfillDone: true },
	);
	if (focus) await pickFocus(db, o.playerId, focus, now);

	const drills = await db
		.select({
			id: schema.drill.id,
			kind: schema.drill.kind,
			area: schema.drill.area,
		})
		.from(schema.drill)
		.where(eq(schema.drill.playerId, o.playerId));
	const mistakeDrillIds = drills
		.filter((d) => d.kind === "mistake" && d.area !== "missed_wins")
		.map((d) => d.id)
		.sort();
	const missedWinDrillIds = drills
		.filter((d) => d.kind === "mistake" && d.area === "missed_wins")
		.map((d) => d.id)
		.sort();
	const openingDrillIds = drills
		.filter((d) => d.kind === "opening")
		.map((d) => d.id)
		.sort();
	const answers = await seedAnswers(
		db,
		o.playerId,
		mistakeDrillIds,
		o.answers ?? 0,
		now,
	);

	const [white] = await db
		.select({ tree: schema.repertoireBase.tree })
		.from(schema.repertoireBase)
		.where(
			and(
				eq(schema.repertoireBase.playerId, o.playerId),
				inArray(schema.repertoireBase.colour, ["white"]),
			),
		);
	return {
		playerId: o.playerId,
		username: o.username,
		gameIds,
		mistakes,
		mistakeDrillIds,
		missedWinDrillIds,
		openingDrillIds,
		whiteMoveAfterE4E5: white ? moveAfter(white.tree, ["e2e4", "e7e5"]) : null,
		answers,
		focus,
		puzzles,
	};
}

/** The Player's move in a base tree after `path`. */
function moveAfter(tree: BaseTree, path: string[]): string | null {
	const chess = new Chess();
	for (const m of path) play(chess, m);
	return tree.nodes[positionKey(chess.fen())]?.move?.uci ?? null;
}

if (import.meta.main) {
	const { values } = parseArgs({
		args: Bun.argv.slice(2),
		options: {
			player: { type: "string", default: "fixture" },
			username: { type: "string", default: "seedplayer" },
			games: { type: "string", default: "300" },
			mistakes: { type: "string", default: "4" },
			focus: { type: "string" },
			answers: { type: "string", default: "400" },
		},
		allowPositionals: false,
	});
	const url = process.env.DATABASE_URL;
	if (!url) throw new Error("DATABASE_URL must point at the local database");
	const { SQL: BunSQL } = await import("bun");
	const { drizzle } = await import("drizzle-orm/bun-sql");
	const client = new BunSQL(url);
	const db = drizzle({ client, schema }) as unknown as Db;
	const focus = values.focus as Candidate | undefined;
	if (focus !== undefined && !CANDIDATES.includes(focus))
		throw new Error(`--focus must be one of ${CANDIDATES.join(", ")}`);
	const seeded = await seedOfflinePlayer(db, {
		playerId: String(values.player),
		username: String(values.username),
		games: Number(values.games),
		mistakesPerGame: Number(values.mistakes),
		focus: focus ?? null,
		answers: Number(values.answers),
	});
	console.log(
		`seeded Player ${seeded.playerId}: ${seeded.gameIds.length} Games, ${seeded.mistakes} Mistakes, ${seeded.mistakeDrillIds.length + seeded.missedWinDrillIds.length} Mistake Drills (${seeded.missedWinDrillIds.length} Missed Wins), ${seeded.openingDrillIds.length} Opening Drills, ${seeded.answers} Answers, ${seeded.puzzles.kept} puzzles, Focus ${seeded.focus ?? "computed"}`,
	);
	await client.close();
	process.exit(0);
}
