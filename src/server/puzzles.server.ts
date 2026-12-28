/**
 * The lichess puzzle database (CC0, `puzzle.source`): the monthly import job
 * and its first run (plan 002, "Puzzles").
 *
 * The decompressed file is about 1 GB and the jobs pod has 512 Mi, so the
 * import streams it: one line at a time, upserted in batches of 1,000, with
 * nothing else held. It keeps popular, often-played puzzles rated 600 to
 * 2,800. Running it again upserts the same rows, so a retry is harmless.
 *
 * This module imports db.server for its types only, so e2e/stack.ts can call
 * importPuzzles over its own Drizzle client without starting the app pool.
 */
import { getLogger } from "@viktorbarzin/log";
import { sql } from "drizzle-orm";

import { puzzle } from "#/server/db/schema.server";
import type { Db } from "#/server/db.server";
import { puzzlesUrl } from "#/server/env.server";
import type { JobDeps, JobPayloads } from "#/server/jobs/queues.server";

const log = getLogger("chess-coach.puzzles");

export const IMPORT_FILTER = {
	minPopularity: 80,
	minPlays: 500,
	minRating: 600,
	maxRating: 2800,
} as const;
const BATCH = 1000;

const COLUMNS = [
	"PuzzleId",
	"FEN",
	"Moves",
	"Rating",
	"RatingDeviation",
	"Popularity",
	"NbPlays",
	"Themes",
	"GameUrl",
	"OpeningTags",
] as const;

type Row = typeof puzzle.$inferInsert;

/** The lines of a UTF-8 byte stream, without their line ends. */
async function* lines(
	stream: ReadableStream<Uint8Array>,
): AsyncGenerator<string> {
	const decoder = new TextDecoder();
	let rest = "";
	for await (const bytes of stream) {
		const text = rest + decoder.decode(bytes, { stream: true });
		let start = 0;
		let end = text.indexOf("\n");
		while (end >= 0) {
			yield text.slice(start, end).replace(/\r$/, "");
			start = end + 1;
			end = text.indexOf("\n", start);
		}
		rest = text.slice(start);
	}
	rest += decoder.decode();
	if (rest !== "") yield rest.replace(/\r$/, "");
}

const int = (text: string | undefined): number | null =>
	text !== undefined && /^-?\d+$/.test(text) ? Number(text) : null;

/** One CSV line as a row to keep, or null when it fails a filter or is malformed. */
function keep(fields: string[], at: Record<string, number>): Row | null {
	const get = (name: (typeof COLUMNS)[number]) => fields[at[name] ?? -1];
	const rating = int(get("Rating"));
	const popularity = int(get("Popularity"));
	const plays = int(get("NbPlays"));
	const id = get("PuzzleId");
	const fen = get("FEN");
	const moves = get("Moves")?.split(" ").filter(Boolean) ?? [];
	if (rating === null || popularity === null || plays === null) return null;
	if (!id || !fen || moves.length < 2) return null;
	if (
		popularity < IMPORT_FILTER.minPopularity ||
		plays < IMPORT_FILTER.minPlays ||
		rating < IMPORT_FILTER.minRating ||
		rating > IMPORT_FILTER.maxRating
	)
		return null;
	return {
		id,
		fen,
		moves,
		rating,
		themes: get("Themes")?.split(" ").filter(Boolean) ?? [],
		popularity,
		plays,
	};
}

async function upsert(db: Db, rows: Row[]): Promise<void> {
	if (rows.length === 0) return;
	await db
		.insert(puzzle)
		.values(rows)
		.onConflictDoUpdate({
			target: puzzle.id,
			set: {
				fen: sql`excluded.fen`,
				moves: sql`excluded.moves`,
				rating: sql`excluded.rating`,
				themes: sql`excluded.themes`,
				popularity: sql`excluded.popularity`,
				plays: sql`excluded.plays`,
				importedAt: sql`now()`,
			},
		});
}

/**
 * Filter and upsert the decompressed lichess CSV. The header names the
 * columns; lichess fields hold no commas, so a line splits on them. Counts
 * the data rows read and kept.
 */
export async function importPuzzles(
	db: Db,
	csv: ReadableStream<Uint8Array>,
): Promise<{ read: number; kept: number }> {
	let at: Record<string, number> | null = null;
	let read = 0;
	let kept = 0;
	let batch: Row[] = [];
	for await (const line of lines(csv)) {
		if (line === "") continue;
		const fields = line.split(",");
		if (at === null) {
			const index = Object.fromEntries(fields.map((name, i) => [name, i]));
			const missing = COLUMNS.filter((c) => !(c in index));
			if (missing.length > 0)
				throw new Error(`puzzle CSV header lacks ${missing.join(", ")}`);
			at = index;
			continue;
		}
		read += 1;
		const row = keep(fields, at);
		if (!row) continue;
		kept += 1;
		batch.push(row);
		if (batch.length >= BATCH) {
			await upsert(db, batch);
			batch = [];
		}
	}
	await upsert(db, batch);
	return { read, kept };
}

/** The `puzzles-import` job: fetch PUZZLES_URL (or `data.url`), import it. */
export async function runPuzzleImport(
	deps: JobDeps,
	data: JobPayloads["puzzles-import"],
): Promise<void> {
	const url = data.url ?? puzzlesUrl();
	const response = await fetch(url);
	if (!response.ok || !response.body)
		throw new Error(`puzzle download failed: ${response.status} ${url}`);
	// Bun's DecompressionStream takes "zstd" (Bun.CompressionFormat) and
	// decodes as the bytes arrive; the DOM lib's CompressionFormat lacks it.
	const body = new URL(url).pathname.endsWith(".zst")
		? response.body.pipeThrough(
				new DecompressionStream("zstd" as CompressionFormat),
			)
		: response.body;
	const started = deps.now();
	const { read, kept } = await importPuzzles(deps.db, body);
	log.info("puzzles imported", {
		url,
		read,
		kept,
		seconds: (deps.now().getTime() - started.getTime()) / 1000,
	});
}

/** At jobs start: queue the first import when the puzzle table is empty. */
export async function ensurePuzzles(deps: JobDeps): Promise<void> {
	const [any] = await deps.db.select({ id: puzzle.id }).from(puzzle).limit(1);
	if (!any) await deps.send("puzzles-import", {});
}
