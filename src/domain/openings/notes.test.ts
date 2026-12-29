import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { familyOf, type OpeningsTable, openingAt } from "./index";
import { NOTE_FAMILY, OPENING_NOTES } from "./notes";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -";

/** Every family named in the vendored lichess list. */
const LIST_FAMILIES = new Set(
	["a", "b", "c", "d", "e"].flatMap((letter) =>
		readFileSync(
			resolve(import.meta.dir, `../../../assets/chess-openings/${letter}.tsv`),
			"utf8",
		)
			.split("\n")
			.slice(1)
			.map((row) => row.split("\t")[1])
			.filter((name): name is string => !!name)
			.map(familyOf),
	),
);

/** Sentence ends: a stop followed by a space or the end. "1...e5" and "3.Bb5" do not count. */
function sentences(note: string): number {
	return note.match(/[.!?](?=\s|$)/g)?.length ?? 0;
}

describe("003 US5.3 opening-info.style-note", () => {
	test("003 US5.3 opening-info.style-note: every note and fold names a family of the vendored list", () => {
		const named = [
			...Object.keys(OPENING_NOTES),
			...Object.keys(NOTE_FAMILY),
			...Object.values(NOTE_FAMILY),
		];
		expect(named.filter((family) => !LIST_FAMILIES.has(family))).toEqual([]);
	});

	test("003 US5.3 opening-info.style-note: each note has 2 or 3 sentences and no em or en dash", () => {
		const wrong = Object.entries(OPENING_NOTES)
			.filter(
				([, note]) =>
					![2, 3].includes(sentences(note)) || /[\u2013\u2014]/.test(note),
			)
			.map(([family]) => family);
		expect(wrong).toEqual([]);
	});

	test("003 US5.3 opening-info.style-note: no family resolves to two notes", () => {
		// A folded family with a note of its own would hide that note.
		const shadowed = Object.keys(NOTE_FAMILY).filter(
			(family) => family in OPENING_NOTES,
		);
		expect(shadowed).toEqual([]);
		// Each fold lands on a note in one step, never on another fold.
		for (const parent of Object.values(NOTE_FAMILY)) {
			expect(OPENING_NOTES[parent]).toBeString();
			expect(NOTE_FAMILY[parent]).toBeUndefined();
		}
		// Notes are distinct texts.
		const texts = Object.values(OPENING_NOTES);
		expect(new Set(texts).size).toBe(texts.length);
	});

	test("003 US5.3 opening-info.style-note: there are 55 to 65 notes", () => {
		const count = Object.keys(OPENING_NOTES).length;
		expect(count).toBeGreaterThanOrEqual(55);
		expect(count).toBeLessThanOrEqual(65);
	});

	test("003 US5.3 opening-info.style-note: openingAt returns the parent's note for a folded variant", () => {
		const accepted = "rnbqkbnr/pppp1ppp/8/8/4Pp2/8/PPPP2PP/RNBQKBNR w KQkq -";
		const table: OpeningsTable = {
			[accepted]: ["C33", "King's Gambit Accepted"],
		};
		expect(openingAt([START, accepted], table)).toEqual({
			eco: "C33",
			name: "King's Gambit Accepted",
			family: "King's Gambit Accepted",
			note: OPENING_NOTES["King's Gambit"],
		});
	});
});
