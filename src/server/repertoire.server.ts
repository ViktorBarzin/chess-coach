/**
 * The Repertoire on the server (spec 003): builds each Player's base trees
 * (`repertoire-build` job), keeps their Opening Drill rows in step with the
 * effective trees, stores the Player's edits and serves the Repertoire to
 * the device.
 *
 * Stubs until the repertoire-server owner builds them: each is a harmless
 * no-op, so the code paths that call them already run.
 */
import type {
	Need,
	RepertoireData,
	RepertoireEditEntry,
} from "#/domain/repertoire-types";
import type { RepertoireView } from "#/lib/views";
import type { Db, Tx } from "#/server/db.server";
import type { JobDeps, JobPayloads, Send } from "#/server/jobs/queues.server";

/** The `repertoire-build` job: one Player, or a send per Player whose Backfill is done. */
export async function runRepertoireBuild(
	_deps: JobDeps,
	_data: JobPayloads["repertoire-build"],
): Promise<void> {}

/** Build both colours' base trees of one Player and queue what the build lacked. */
export async function buildForPlayer(
	_deps: JobDeps,
	_playerId: string,
): Promise<{ changed: boolean; needs: Need[] }> {
	return { changed: false, needs: [] };
}

/** Add and retire the Player's Opening Drill rows to match the effective trees. */
export async function syncOpeningDrills(
	_tx: Db | Tx,
	_playerId: string,
	_now: Date,
): Promise<{ added: number; retired: number }> {
	return { added: 0, retired: 0 };
}

/**
 * Queue the build of every Player whose engine `position` jobs finished
 * since their last build. Returns how many builds it queued.
 */
export async function wakeRepertoireBuilds(_deps: JobDeps): Promise<number> {
	return 0;
}

/** Both colours' base trees and the Player's edits. */
export async function repertoireData(
	_db: Db | Tx,
	_playerId: string,
): Promise<RepertoireData> {
	return { bases: [], edits: [] };
}

/** Store one edit from the device; a retried push stores nothing new. */
export async function appendRepertoireEdit(
	_db: Db,
	_send: Send,
	_playerId: string,
	_entry: RepertoireEditEntry & { deviceId: string },
): Promise<{ stored: boolean }> {
	return { stored: false };
}

/** What the Repertoire page shows. */
export async function repertoireView(
	_db: Db | Tx,
	_playerId: string,
): Promise<RepertoireView> {
	return { data: { bases: [], edits: [] }, backfillDone: false, band: null };
}
