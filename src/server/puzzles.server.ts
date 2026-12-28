/**
 * The lichess puzzle database (CC0): the monthly import job and its first
 * run (plan 002, "Puzzles"). Stub: the server owner fills it.
 */
import type { Db } from "#/server/db.server";
import type { JobDeps, JobPayloads } from "#/server/jobs/queues.server";

/** Filters and upserts the decompressed CSV; counts rows read and kept. */
export async function importPuzzles(
	_db: Db,
	_csv: ReadableStream<Uint8Array>,
): Promise<{ read: number; kept: number }> {
	throw new Error("002: not built yet");
}

/** The `puzzles-import` job: fetch PUZZLES_URL (or `data.url`), import it. */
export async function runPuzzleImport(
	_deps: JobDeps,
	_data: JobPayloads["puzzles-import"],
): Promise<void> {
	throw new Error("002: not built yet");
}

/** At jobs start: queue the first import when the puzzle table is empty. */
export async function ensurePuzzles(_deps: JobDeps): Promise<void> {
	throw new Error("002: not built yet");
}
