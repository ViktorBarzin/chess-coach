/**
 * Seeds a local database for specs/002-training/quickstart.md: the Player
 * `fixture` (the dev user `DEV_USER=fixture`) with a Linked Account, 10
 * Analysed Games holding 40 ready Mistakes and their Mistake Drills, the
 * 1,000 fixture puzzles of test/fixtures/puzzles/sample.csv, and the Focus
 * overridden to the endgame.
 *
 *   DATABASE_URL=... bun run seed:training
 *
 * The Games are seeded random legal play, so every run writes the same rows;
 * a second run changes nothing but appends one more Focus setting. Scores
 * are made up but follow the rules the app reads: the best move is the
 * Mistake position's top score, a second move is within 5 points of it (a
 * Hard Solve), and the move played in the Game lost 10 or more points.
 */

import { resolve } from "node:path";
import { SQL } from "bun";
import { Chess } from "chess.js";
import { drizzle } from "drizzle-orm/bun-sql";

import { winChance } from "#/domain/win-chance";
import * as schema from "#/server/db/schema.server";
import type { Db } from "#/server/db.server";
import { addMistakeDrills } from "#/server/drills.server";
import { importPuzzles } from "#/server/puzzles.server";

const PLAYER = "fixture";
const USERNAME = "seedplayer";
const GAMES = 10;
const MISTAKES_PER_GAME = 4;
const PLIES = 90;

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point at the local database");
const client = new SQL(url);
const db = drizzle({ client, schema }) as unknown as Db;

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

type Colour = "white" | "black";
type Phase = "opening" | "middlegame" | "endgame";

const uci = (m: { from: string; to: string; promotion?: string }) =>
	m.from + m.to + (m.promotion ?? "");

/** Random legal play from the start; stops early at a game end. */
function randomGame(random: () => number): { fens: string[]; moves: string[] } {
	const chess = new Chess();
	const fens: string[] = [];
	const moves: string[] = [];
	while (moves.length < PLIES && !chess.isGameOver()) {
		const legal = chess.moves({ verbose: true });
		const move = legal[Math.floor(random() * legal.length)];
		if (!move) break;
		fens.push(chess.fen());
		moves.push(uci(move));
		chess.move(move);
	}
	return { fens, moves };
}

function phaseOf(ply: number): Phase {
	if (ply < 24) return "opening";
	if (ply < 50) return "middlegame";
	return "endgame";
}

const now = new Date();
await db.insert(schema.player).values({ id: PLAYER }).onConflictDoNothing();
await db
	.insert(schema.linkedAccount)
	.values({
		playerId: PLAYER,
		username: USERNAME,
		active: true,
		backfillTotal: GAMES,
		backfillState: "done",
		lastCheckAt: now,
	})
	.onConflictDoNothing();

let mistakes = 0;
for (let g = 0; g < GAMES; g++) {
	const random = rng(1000 + g);
	const colour: Colour = g % 2 === 0 ? "white" : "black";
	const { fens, moves } = randomGame(random);
	const id = `seed-${g}`;
	const endTime = new Date(now.getTime() - (g + 1) * 26 * 3600_000);
	const opponent = `rival${g % 3}`;
	await db
		.insert(schema.game)
		.values({
			id,
			url: `https://www.chess.com/game/live/${id}`,
			white: colour === "white" ? USERNAME : opponent,
			black: colour === "black" ? USERNAME : opponent,
			whiteRating: 1500 + g * 5,
			blackRating: 1500 - g * 5,
			timeClass: g % 3 === 2 ? "rapid" : "blitz",
			timeControl: g % 3 === 2 ? "600" : "180",
			endTime,
			whiteResult: "win",
			blackResult: "resigned",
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
			finishedAt: endTime,
			derivedAt: endTime,
			// Backfill Games are searched at the fast budget (005 `report.quick-note`).
			budget: "fast",
		})
		.onConflictDoNothing();
	await db
		.insert(schema.playerGame)
		.values({
			playerId: PLAYER,
			gameId: id,
			username: USERNAME,
			colour,
			source: "backfill",
		})
		.onConflictDoNothing();

	// The Player's own plies, spread over the Game.
	const own = moves
		.map((_, ply) => ply)
		.filter((ply) => (ply % 2 === 0) === (colour === "white"));
	const step = Math.max(1, Math.floor(own.length / MISTAKES_PER_GAME));
	for (let k = 0; k < MISTAKES_PER_GAME; k++) {
		const ply = own[Math.min(own.length - 1, 4 + k * step)];
		if (ply === undefined) continue;
		const fen = fens[ply] as string;
		const played = moves[ply] as string;
		const legal = new Chess(fen).moves({ verbose: true }).map(uci);
		const others = legal.filter((m) => m !== played);
		const [best, second] = others;
		if (!best) continue;
		const pov = colour === "white" ? 1 : -1;
		// Scores from the Player's side, then stored from White's side.
		const ownCp = (m: string): number =>
			m === best
				? 80
				: m === second
					? 65
					: m === played
						? -250
						: -60 - Math.floor(random() * 120);
		await db
			.insert(schema.moveEval)
			.values(
				legal.map((m) => ({
					gameId: id,
					ply,
					uci: m,
					cp: pov * ownCp(m),
					mate: null,
					nodes: 100_000,
				})),
			)
			.onConflictDoNothing();
		const line = new Chess(fen);
		const pv = [best];
		line.move({
			from: best.slice(0, 2),
			to: best.slice(2, 4),
			promotion: best[4],
		});
		for (let i = 0; i < 3 && !line.isGameOver(); i++) {
			const next = line.moves({ verbose: true })[0];
			if (!next) break;
			pv.push(uci(next));
			line.move(next);
		}
		await db
			.insert(schema.positionEval)
			.values({ gameId: id, ply, cp: pov * 80, mate: null, best, pv })
			.onConflictDoNothing();
		const score = (m: string) => ({ cp: pov * ownCp(m), mate: null });
		const other: Colour = colour === "white" ? "black" : "white";
		const winBefore = winChance(score(best), colour, other);
		const winAfter = winChance(score(played), colour, other);
		const phase = phaseOf(ply);
		await db
			.insert(schema.mistake)
			.values({
				gameId: id,
				ply,
				colour,
				fen,
				played,
				best,
				winBefore,
				winAfter,
				loss: winBefore - winAfter,
				phase,
				tags: [],
				area: phase,
				clockLeftCs: null,
				spentCs: null,
				ready: true,
			})
			.onConflictDoNothing();
		mistakes += 1;
	}
	await addMistakeDrills(db, id, endTime);
}

const puzzles = await importPuzzles(
	db,
	Bun.file(
		resolve(import.meta.dir, "../test/fixtures/puzzles/sample.csv"),
	).stream(),
);

// The Focus override, as the Focus page writes it (`focus.override`).
await db.insert(schema.logEntry).values({
	id: crypto.randomUUID(),
	playerId: PLAYER,
	kind: "setting",
	madeAt: now,
	deviceId: "seed",
	payload: { key: "focus_override", value: "endgame" },
});

console.log(
	`seeded Player ${PLAYER}: ${GAMES} Games, ${mistakes} Mistakes, ${puzzles.kept} of ${puzzles.read} puzzles, Focus endgame`,
);
await client.close();
process.exit(0);
