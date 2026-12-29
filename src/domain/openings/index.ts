/**
 * Opening names, ECO codes and style notes (spec 003, `opening-info.name`,
 * `opening-info.style-note`). Client-safe. The table is made from the
 * vendored lichess list by scripts/make-openings.ts and loaded on demand.
 */
import type { PositionKey } from "../repertoire-types";
import { NOTE_FAMILY, OPENING_NOTES } from "./notes";

/** `[eco, name]` of each named position. */
export type OpeningsTable = Record<PositionKey, [eco: string, name: string]>;

export interface OpeningInfo {
	eco: string;
	/** "Family: Variation, Subvariation", as the list writes it. */
	name: string;
	family: string;
	note?: string;
}

/** The family of an opening name: the text before its first colon, trimmed. */
export function familyOf(name: string): string {
	const colon = name.indexOf(":");
	return (colon === -1 ? name : name.slice(0, colon)).trim();
}

/**
 * The opening at the end of `path`, the position keys from the start to the
 * position: walking back from the last key, the first named one, as the
 * list's README recommends. Null when none is named.
 */
export function openingAt(
	path: readonly PositionKey[],
	table: OpeningsTable,
): OpeningInfo | null {
	for (let i = path.length - 1; i >= 0; i--) {
		const key = path[i];
		const entry = key === undefined ? undefined : table[key];
		if (entry === undefined) continue;
		const [eco, name] = entry;
		const family = familyOf(name);
		const note = OPENING_NOTES[NOTE_FAMILY[family] ?? family];
		return note === undefined
			? { eco, name, family }
			: { eco, name, family, note };
	}
	return null;
}

/**
 * The openings table. A dynamic import, so the data lands in its own hashed
 * JS chunk: the Session bundle does not grow, and the service worker's
 * `**\/*.js` precache holds it for offline use.
 */
export async function loadOpenings(): Promise<OpeningsTable> {
	const mod = await import("./openings.gen.json");
	// JSON arrays type as string[]; make-openings.ts writes [eco, name] pairs.
	return mod.default as unknown as OpeningsTable;
}
