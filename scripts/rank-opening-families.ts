/**
 * Ranks opening families for the style notes (spec 003,
 * `opening-info.style-note`; research R7). A one-off: run it when the notes
 * are chosen, paste its table into research R7.
 *
 *   bun scripts/rank-opening-families.ts [--games <dir>] [--limit 60]
 *
 * `--games` is a folder of chess.com archive JSON: `{ "games": [...] }` as
 * the archive API answers, or the `{ "months": { "YYYY/MM": [...] } }` shape
 * of test/fixtures/chesscom. Each Game is replayed and named with
 * `openingAt`, and its family is counted once. Families are folded through
 * `NOTE_FAMILY`, ranked by Games reached, then by how many named lines the
 * family has in the vendored list.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { familyOf, type OpeningsTable, openingAt } from "#/domain/openings";
import { NOTE_FAMILY } from "#/domain/openings/notes";
import { parsePgn } from "#/domain/pgn";
import { lineKeys } from "#/domain/position-key";
import {
	buildOpeningsTable,
	OPENINGS_FILES,
	OPENINGS_JSON,
} from "./make-openings";

export interface RankedFamily {
	family: string;
	games: number;
	lines: number;
}

/** The family whose note a family shares. */
function noteFamily(family: string): string {
	return NOTE_FAMILY[family] ?? family;
}

/** Named lines per (folded) family in the TSV texts (`eco\tname\tpgn`, a header first). */
export function linesPerFamily(tsvTexts: string[]): Map<string, number> {
	const lines = new Map<string, number>();
	for (const text of tsvTexts) {
		for (const row of text.split("\n").slice(1)) {
			const name = row.split("\t")[1];
			if (!name) continue;
			const family = noteFamily(familyOf(name));
			lines.set(family, (lines.get(family) ?? 0) + 1);
		}
	}
	return lines;
}

/** Games reached per (folded) family; a Game with no named position counts for none. */
export function gamesPerFamily(
	pgns: Iterable<string>,
	table: OpeningsTable,
): Map<string, number> {
	const games = new Map<string, number>();
	for (const pgn of pgns) {
		const { moves } = parsePgn(pgn);
		const info = openingAt(lineKeys(moves, moves.length), table);
		if (info === null) continue;
		const family = noteFamily(info.family);
		games.set(family, (games.get(family) ?? 0) + 1);
	}
	return games;
}

/** Families by Games reached, then by named lines, then by name; the first `limit`. */
export function rankFamilies(
	lines: Map<string, number>,
	games: Map<string, number>,
	limit: number,
): RankedFamily[] {
	return [...lines.keys()]
		.map((family) => ({
			family,
			games: games.get(family) ?? 0,
			lines: lines.get(family) ?? 0,
		}))
		.sort(
			(a, b) =>
				b.games - a.games ||
				b.lines - a.lines ||
				a.family.localeCompare(b.family),
		)
		.slice(0, limit);
}

/** The standard-chess PGNs of every archive JSON file in `dir`. */
function* archivePgns(dir: string): Generator<string> {
	for (const file of readdirSync(dir).sort()) {
		if (!file.endsWith(".json")) continue;
		const doc = JSON.parse(readFileSync(join(dir, file), "utf8")) as {
			games?: { pgn?: string; rules?: string }[];
			months?: Record<string, { pgn?: string; rules?: string }[]>;
		};
		const list = doc.games ?? Object.values(doc.months ?? {}).flat();
		for (const game of list) {
			if (game.pgn && (game.rules ?? "chess") === "chess") yield game.pgn;
		}
	}
}

function arg(name: string): string | undefined {
	const at = process.argv.indexOf(name);
	return at === -1 ? undefined : process.argv[at + 1];
}

if (import.meta.main) {
	const tsvTexts = OPENINGS_FILES.map((path) => readFileSync(path, "utf8"));
	const table: OpeningsTable = existsSync(OPENINGS_JSON)
		? JSON.parse(readFileSync(OPENINGS_JSON, "utf8"))
		: buildOpeningsTable(tsvTexts);
	const dir = arg("--games");
	const pgns = dir === undefined ? [] : [...archivePgns(dir)];
	const games = gamesPerFamily(pgns, table);
	const ranked = rankFamilies(
		linesPerFamily(tsvTexts),
		games,
		Number(arg("--limit") ?? 60),
	);
	console.log(
		`${pgns.length} Games read, ${games.size} families reached by them`,
	);
	console.log("\n| # | Family | Games | Named lines |\n|---|---|---|---|");
	ranked.forEach((r, i) => {
		console.log(`| ${i + 1} | ${r.family} | ${r.games} | ${r.lines} |`);
	});
}
