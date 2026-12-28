/**
 * Writes test/fixtures/puzzles/sample.csv: 1,000 rows in the lichess puzzle
 * database's CSV shape (PuzzleId,FEN,Moves,Rating,RatingDeviation,
 * Popularity,NbPlays,Themes,GameUrl,OpeningTags). Nothing is downloaded: each
 * position is random legal play from the start position with a seeded
 * generator, and each solution line is random legal play from that position,
 * so every FEN and move is legal and every run writes the same file.
 *
 *   bun scripts/make-puzzle-fixtures.ts [--out test/fixtures/puzzles]
 *
 * Every 25 rows, four fail one import filter each (Popularity below 80,
 * NbPlays below 500, Rating below 600, Rating above 2,800) and one sits on
 * the Popularity and NbPlays bounds; the 840 kept spread their ratings over
 * 600 to 2,800. Every row has a phase theme and one
 * or two Weakness Area themes, so every theme of CANDIDATE_THEMES appears.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { Chess } from "chess.js";

import { CANDIDATE_THEMES } from "#/domain/puzzle-themes";

export const PUZZLE_CSV_HEADER =
	"PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags";
export const FIXTURE_ROWS = 1000;

const PHASE_THEMES = ["opening", "middlegame", "endgame"] as const;
/** The themes plan 002 maps to the Weakness Areas, plus any the domain adds. */
const AREA_THEMES = [
	...new Set([
		"advantage",
		"crushing",
		"mateIn2",
		"mateIn3",
		"mateIn4",
		"mateIn5",
		"short",
		"oneMove",
		"defensiveMove",
		"quietMove",
		"intermezzo",
		...Object.values(CANDIDATE_THEMES)
			.flat()
			.filter((t) => !(PHASE_THEMES as readonly string[]).includes(t)),
	]),
];

/** mulberry32: a small seeded generator, so the file never changes. */
function random(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function uci(m: { from: string; to: string; promotion?: string }): string {
	return `${m.from}${m.to}${m.promotion ?? ""}`;
}

/** A position after random play, and a solution line of `plies` legal moves from it. */
function puzzleLine(
	rand: () => number,
	plies: number,
): { fen: string; moves: string[] } {
	for (;;) {
		const chess = new Chess();
		const opening = 8 + Math.floor(rand() * 40);
		for (let i = 0; i < opening && !chess.isGameOver(); i += 1) {
			const legal = chess.moves({ verbose: true });
			const pick = legal[Math.floor(rand() * legal.length)];
			if (pick) chess.move(pick);
		}
		if (chess.isGameOver()) continue;
		const fen = chess.fen();
		const moves: string[] = [];
		while (moves.length < plies && !chess.isGameOver()) {
			const legal = chess.moves({ verbose: true });
			const pick = legal[Math.floor(rand() * legal.length)];
			if (!pick) break;
			chess.move(pick);
			moves.push(uci(pick));
		}
		if (moves.length === plies) return { fen, moves };
	}
}

export function puzzleFixtureRows(): string[] {
	const rand = random(20261228);
	const rows: string[] = [];
	let kept = 0;
	for (let i = 0; i < FIXTURE_ROWS; i += 1) {
		const plies = 2 * (1 + (i % 3));
		const { fen, moves } = puzzleLine(rand, plies);
		const fail = i % 25;
		let rating = 600 + Math.round((((kept * 389) % 840) / 839) * 2200);
		let popularity = 80 + (i % 21);
		let plays = 500 + ((i * 37) % 20000);
		if (fail === 0) popularity = 79;
		else if (fail === 1) plays = 499;
		else if (fail === 2) rating = 599;
		else if (fail === 3) rating = 2801;
		else kept += 1;
		// Kept rows on the edges: the filters include their bounds.
		if (fail === 4) {
			popularity = 80;
			plays = 500;
		}
		const themes = [
			PHASE_THEMES[i % PHASE_THEMES.length],
			AREA_THEMES[i % AREA_THEMES.length],
			...(i % 2 === 0 ? [AREA_THEMES[(i * 7 + 3) % AREA_THEMES.length]] : []),
		];
		const id = `F${i.toString(36).padStart(4, "0")}`;
		rows.push(
			[
				id,
				fen,
				moves.join(" "),
				rating,
				75,
				popularity,
				plays,
				[...new Set(themes)].join(" "),
				`https://lichess.org/fixture${i}#${10 + (i % 40)}`,
				i % 4 === 0 ? "Italian_Game Italian_Game_Classical_Variation" : "",
			].join(","),
		);
	}
	return rows;
}

if (import.meta.main) {
	const { values } = parseArgs({
		options: { out: { type: "string", default: "test/fixtures/puzzles" } },
	});
	const out = resolve(values.out as string);
	mkdirSync(out, { recursive: true });
	writeFileSync(
		resolve(out, "sample.csv"),
		`${[PUZZLE_CSV_HEADER, ...puzzleFixtureRows()].join("\n")}\n`,
	);
	console.log(`wrote ${FIXTURE_ROWS} puzzles to ${out}/sample.csv`);
}
