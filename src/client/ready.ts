/**
 * Ready Offline (spec 004, `ready.indicator`, `ready.ios-home-screen`,
 * `mirror.lasting-storage`): whether this device holds everything needed to
 * train with no connection, and what is still missing. Pure, so the rule is
 * tested without a browser; src/client/ready-offline.tsx gathers the input.
 */
import { CANDIDATE_LABEL } from "#/components/labels";
import { CANDIDATES, type Candidate } from "#/domain/types";
import { RESERVE_TARGET } from "#/lib/sync-types";

export type ReadyItem = "app" | "data" | "puzzles" | "storage" | "home_screen";

export interface ReadinessInput {
	/** A service worker is active for the app. */
	workerActive: boolean;
	/** Its precache holds the shell, the build and the engine (`mirror.engine`). */
	precacheComplete: boolean;
	/** A full pull pass has finished at least once (meta.lastSyncAt). */
	synced: boolean;
	/** meta.head: the server's latest change at the last pull page. */
	head: number;
	/** meta.seenSeq: the highest change the device holds. */
	seenSeq: number;
	/** A pull pass is still paging (meta.passXmin is set). */
	paging: boolean;
	/**
	 * The server said something changed (a realtime ["sync"] event) and no
	 * pull since has finished.
	 */
	heard: boolean;
	/** Reserve puzzles held per candidate; a candidate not listed holds none. */
	reserve: { candidate: Candidate; held: number; exhausted: boolean }[];
	/** navigator.storage.persisted(); null until known or with no such API. */
	persisted: boolean | null;
	/** An iPhone or iPad. */
	ios: boolean;
	/** Runs from the home screen. */
	standalone: boolean;
}

export interface Missing {
	item: ReadyItem;
	/** What is missing, in words for the Player. */
	detail: string;
	/** 0 to 1 where the download has a measure, else null. */
	progress: number | null;
}

export interface Readiness {
	ready: boolean;
	missing: Missing[];
	/**
	 * Told to the Player but left out of `ready`: the Player often cannot
	 * change them, as desktop Chrome refuses lasting storage to a tab that is
	 * not installed (`mirror.lasting-storage` asks only that the app say so).
	 */
	warnings: Missing[];
}

export const STORAGE_REFUSED =
	"The browser refused lasting storage, so it may clear what this device holds. Answers not yet sent would then be lost.";

export const HOME_SCREEN_NEEDED =
	"Add chess-coach to the Home Screen: iOS may clear a website's storage after some days without use, but keeps a home-screen app's.";

export function readiness(input: ReadinessInput): Readiness {
	const missing: Missing[] = [];

	if (!input.workerActive || !input.precacheComplete)
		missing.push({
			item: "app",
			detail: input.workerActive
				? "The app's files and the engine are still being stored."
				: "The app is not stored on this device yet.",
			progress: null,
		});

	// The pull cursor is a transaction watermark, not a seq: the device is
	// current when it holds a seq at or above the server's head, with no
	// pass still paging and no change heard of since (contracts/sync-api.md).
	if (
		!input.synced ||
		input.paging ||
		input.heard ||
		input.seenSeq < input.head
	) {
		missing.push({
			item: "data",
			detail: input.synced
				? "Your training data is still being received."
				: "Your training data has not been received yet.",
			progress:
				input.head > 0
					? Math.min(1, input.seenSeq / input.head)
					: input.synced
						? null
						: 0,
		});
	}

	const held = new Map(input.reserve.map((r) => [r.candidate, r]));
	const short: string[] = [];
	let counted = 0;
	for (const candidate of CANDIDATES) {
		const r = held.get(candidate);
		const met = r ? r.exhausted || r.held >= RESERVE_TARGET : false;
		counted += met ? RESERVE_TARGET : Math.min(r?.held ?? 0, RESERVE_TARGET);
		if (!met)
			short.push(
				`${CANDIDATE_LABEL[candidate]} ${r?.held ?? 0} of ${RESERVE_TARGET}`,
			);
	}
	if (short.length > 0)
		missing.push({
			item: "puzzles",
			detail: `Puzzles kept on the device: ${short.join(", ")}.`,
			progress: counted / (RESERVE_TARGET * CANDIDATES.length),
		});

	if (input.ios && !input.standalone)
		missing.push({
			item: "home_screen",
			detail: HOME_SCREEN_NEEDED,
			progress: null,
		});

	// Unknown (null: not asked yet, or no such API) warns of nothing.
	const warnings: Missing[] =
		input.persisted === false
			? [{ item: "storage", detail: STORAGE_REFUSED, progress: null }]
			: [];

	return { ready: missing.length === 0, missing, warnings };
}
