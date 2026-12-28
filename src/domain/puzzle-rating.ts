/**
 * `puzzle.player-rating`: the rating after the newest Game in the time
 * class of most of the last 100 Games, or 1500 with none.
 */
import { PUZZLE_RATING_DEFAULT } from "./training-types";
import type { TimeClass } from "./types";

const RECENT_GAMES = 100;

/** `rating` is the Player's rating after that Game. */
export function puzzleRating(
	games: readonly { timeClass: TimeClass; endTime: string; rating: number }[],
): number {
	const recent = [...games]
		.sort((a, b) => Date.parse(b.endTime) - Date.parse(a.endTime))
		.slice(0, RECENT_GAMES);
	const newest = recent[0];
	if (newest === undefined) return PUZZLE_RATING_DEFAULT;
	const counts = new Map<TimeClass, number>();
	for (const g of recent) {
		counts.set(g.timeClass, (counts.get(g.timeClass) ?? 0) + 1);
	}
	// A tie goes to the newest Game's class.
	let cls = newest.timeClass;
	for (const [c, n] of counts) {
		if (n > (counts.get(cls) ?? 0)) cls = c;
	}
	const inClass = recent.find((g) => g.timeClass === cls) ?? newest;
	return inClass.rating;
}
