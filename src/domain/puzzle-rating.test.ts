import { describe, expect, test } from "bun:test";
import { puzzleRating } from "./puzzle-rating";
import type { TimeClass } from "./types";

const game = (timeClass: TimeClass, day: number, rating: number) => ({
	timeClass,
	endTime: new Date(Date.UTC(2026, 0, 1) + day * 86_400_000).toISOString(),
	rating,
});

describe("puzzleRating", () => {
	test("puzzle.player-rating: the rating after the newest Game of the most-played class", () => {
		const games = [
			game("blitz", 1, 1400),
			game("blitz", 2, 1420),
			game("blitz", 3, 1410),
			game("rapid", 4, 1700),
		];
		expect(puzzleRating(games)).toBe(1410);
	});

	test("puzzle.player-rating: only the newest 100 Games count", () => {
		const old = Array.from({ length: 60 }, (_, i) => game("blitz", i, 1300));
		const recent = Array.from({ length: 100 }, (_, i) =>
			game(i % 3 === 0 ? "blitz" : "rapid", 100 + i, 1600 + i),
		);
		// Of the newest 100, 66 are rapid; the newest rapid Game is day 198.
		expect(puzzleRating([...recent, ...old])).toBe(1698);
	});

	test("puzzle.player-rating: a tie goes to the newest Game's class", () => {
		const games = [
			game("blitz", 1, 1400),
			game("rapid", 2, 1650),
			game("blitz", 3, 1420),
			game("rapid", 4, 1660),
		];
		expect(puzzleRating(games)).toBe(1660);
	});
});
