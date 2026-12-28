import { describe, expect, test } from "bun:test";

import {
	mistakeDrillId,
	openingDrillId,
	parseDrillId,
	puzzleDrillId,
} from "./drill-id";
import { START_KEY } from "./position-key";

describe("drill IDs", () => {
	test("a Mistake Drill ID round-trips", () => {
		const id = mistakeDrillId("3a06d6d8-0c4c-5596-b05a-4d78ce095756", 23);
		expect(id).toBe("m:3a06d6d8-0c4c-5596-b05a-4d78ce095756:23");
		expect(parseDrillId(id)).toEqual({
			kind: "mistake",
			gameId: "3a06d6d8-0c4c-5596-b05a-4d78ce095756",
			ply: 23,
		});
	});

	test("a Puzzle Drill ID round-trips", () => {
		expect(puzzleDrillId("00sHx")).toBe("p:00sHx");
		expect(parseDrillId("p:00sHx")).toEqual({
			kind: "puzzle",
			puzzleId: "00sHx",
		});
	});

	test("an Opening Drill ID round-trips", () => {
		const id = openingDrillId("white", START_KEY, "e2e4");
		expect(id).toBe(`o:white:${START_KEY}:e2e4`);
		expect(parseDrillId(id)).toEqual({
			kind: "opening",
			colour: "white",
			positionKey: START_KEY,
			uci: "e2e4",
		});
	});

	test("an Opening Drill ID keeps a position key that holds colons", () => {
		expect(parseDrillId("o:white:rnbqkbnr/8 w KQkq -:e2e4")).toEqual({
			kind: "opening",
			colour: "white",
			positionKey: "rnbqkbnr/8 w KQkq -",
			uci: "e2e4",
		});
		expect(parseDrillId("o:black:k:e7e8q")).toEqual({
			kind: "opening",
			colour: "black",
			positionKey: "k",
			uci: "e7e8q",
		});
	});

	test.each([
		"",
		"x:1",
		"m:game",
		"m:game:x",
		"m::3",
		"m:game:3:4",
		"p:",
		"p:a:b",
		"o:red:k:e2e4",
		"o:white:e2e4",
		"o:white:k:castle",
	])("%p names no Drill", (id) => {
		expect(parseDrillId(id)).toBeNull();
	});
});
