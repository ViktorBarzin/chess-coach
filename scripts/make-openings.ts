/**
 * Writes src/domain/openings/openings.gen.json from the lichess openings list
 * vendored in assets/chess-openings (spec 003, `opening-info.name`; research
 * R6). Each entry's pgn is replayed with chess.js and keyed by `positionKey`,
 * so keys match the Repertoire tree's keys. When two entries reach one
 * position, the one with fewer moves wins, then the first in file order.
 *
 *   bun run make:openings
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Chess } from "chess.js";

import type { OpeningsTable } from "#/domain/openings";
import { positionKey } from "#/domain/position-key";

/** The vendored files, in the order their entries count for ties. */
export const OPENINGS_FILES = ["a", "b", "c", "d", "e"].map((letter) =>
	resolve(import.meta.dir, `../assets/chess-openings/${letter}.tsv`),
);
export const OPENINGS_JSON = resolve(
	import.meta.dir,
	"../src/domain/openings/openings.gen.json",
);

/** SAN moves of a pgn like "1. e4 e5 2. Nf3", move numbers dropped. */
function sanMoves(pgn: string): string[] {
	return pgn
		.trim()
		.split(/\s+/)
		.filter((token) => !/^\d+\.+$/.test(token));
}

/** The table of the TSV texts (`eco\tname\tpgn`, a header line first), in order. */
export function buildOpeningsTable(tsvTexts: string[]): OpeningsTable {
	const table: OpeningsTable = {};
	const plies: Record<string, number> = {};
	for (const text of tsvTexts) {
		const [header, ...rows] = text.split("\n");
		if (header?.trim() !== "eco\tname\tpgn")
			throw new Error(`not an openings TSV: header ${header}`);
		for (const row of rows) {
			if (row.trim() === "") continue;
			const [eco, name, pgn] = row.split("\t");
			if (!eco || !name || !pgn)
				throw new Error(`openings TSV row without eco, name and pgn: ${row}`);
			const moves = sanMoves(pgn);
			const chess = new Chess();
			for (const san of moves) chess.move(san);
			const key = positionKey(chess.fen());
			const known = plies[key];
			if (known !== undefined && known <= moves.length) continue;
			table[key] = [eco, name];
			plies[key] = moves.length;
		}
	}
	return table;
}

if (import.meta.main) {
	const table = buildOpeningsTable(
		OPENINGS_FILES.map((path) => readFileSync(path, "utf8")),
	);
	writeFileSync(OPENINGS_JSON, `${JSON.stringify(table, null, "\t")}\n`);
	console.log(
		`wrote ${Object.keys(table).length} positions to ${OPENINGS_JSON}`,
	);
}
