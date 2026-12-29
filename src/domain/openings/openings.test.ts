import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import {
	buildOpeningsTable,
	OPENINGS_FILES,
	OPENINGS_JSON,
} from "../../../scripts/make-openings";
import { lineKeys, START_KEY } from "../position-key";
import { familyOf, loadOpenings, type OpeningsTable, openingAt } from ".";

/** The keys from the start through `uci`, the start included. */
const path = (...uci: string[]) => lineKeys(uci, uci.length);

const NAJDORF = [
	"e2e4",
	"c7c5",
	"g1f3",
	"d7d6",
	"d2d4",
	"c5d4",
	"f3d4",
	"g8f6",
	"b1c3",
	"a7a6",
];

const table = await loadOpenings();

describe("the openings table", () => {
	test("003 opening-info.name: the committed table is the one the vendored lichess list builds", () => {
		const built = buildOpeningsTable(
			OPENINGS_FILES.map((file) => readFileSync(file, "utf8")),
		);
		const committed = JSON.parse(
			readFileSync(OPENINGS_JSON, "utf8"),
		) as OpeningsTable;
		expect(committed).toEqual(built);
		expect(table).toEqual(built);
		// Research R6: 3,865 entries; at commit 48a8c0e each reaches its own position.
		const count = Object.keys(built).length;
		expect(count).toBeGreaterThan(3_700);
		expect(count).toBeLessThanOrEqual(3_865);
		// Replaying all 3,865 lines with chess.js takes seconds.
	}, 60_000);

	test("003 opening-info.name: two entries on one position keep the one with fewer moves, then the first in file order", () => {
		const head = "eco\tname\tpgn";
		const t = buildOpeningsTable([
			`${head}\nC20\tLong: Way\t1. e4 e5 2. Nf3 Nf6 3. Ng1 Ng8 4. Nf3\nC20\tFirst\t1. e4 e5 2. Nf3\n`,
			`${head}\nC40\tSecond\t1. e4 e5 2. Nf3\n`,
		]);
		expect(t[path("e2e4", "e7e5", "g1f3").at(-1) as string]).toEqual([
			"C20",
			"First",
		]);
		expect(() => buildOpeningsTable(["eco\tpgn\n"])).toThrow();
	});
});

describe("openingAt", () => {
	test("003 US5.1 opening-info.name: a position the list names shows its own name and ECO code", () => {
		expect(openingAt(path("e2e4", "c7c5"), table)).toMatchObject({
			eco: "B20",
			name: "Sicilian Defense",
			family: "Sicilian Defense",
		});
		const najdorf = openingAt(path(...NAJDORF), table);
		expect(najdorf).toMatchObject({
			eco: "B90",
			name: "Sicilian Defense: Najdorf Variation",
			family: "Sicilian Defense",
		});
		// Named by the position, not the move order: 2.Nf3 d6 3.d4 and the rest
		// reach the same Najdorf key.
		expect(table[path(...NAJDORF).at(-1) as string]).toEqual([
			"B90",
			"Sicilian Defense: Najdorf Variation",
		]);
	});

	test("003 US5.2 opening-info.name: a position the list does not name shows the last named position on its line", () => {
		// 6.a3 in the Najdorf is not in the list.
		const sideLine = path(...NAJDORF, "a2a3");
		expect(table[sideLine.at(-1) as string]).toBeUndefined();
		expect(openingAt(sideLine, table)).toMatchObject({
			eco: "B90",
			name: "Sicilian Defense: Najdorf Variation",
		});
		// Two plies past the last name still inherit it.
		const deeper = path(...NAJDORF, "a2a3", "e7e5");
		expect(table[deeper.at(-1) as string]).toBeUndefined();
		expect(openingAt(deeper, table)?.name).toBe(
			"Sicilian Defense: Najdorf Variation",
		);
	});

	test("003 opening-info.name: the start position, and a line with no named position, show no name", () => {
		expect(openingAt([START_KEY], table)).toBeNull();
		expect(openingAt([], table)).toBeNull();
		expect(openingAt(path("e2e4"), {})).toBeNull();
	});

	test("003 opening-info.name: the family is the name before its first colon", () => {
		expect(
			familyOf("Sicilian Defense: Najdorf Variation, English Attack"),
		).toBe("Sicilian Defense");
		expect(familyOf("King's Gambit Accepted")).toBe("King's Gambit Accepted");
	});
});
