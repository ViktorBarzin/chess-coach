/**
 * `puzzle.player-rating`: the rating after the newest Game in the time
 * class of most of the last 100 Games, or 1500. Stub: the domain owner fills it.
 */
import type { TimeClass } from "./types";

export function puzzleRating(
	_games: readonly { timeClass: TimeClass; endTime: string; rating: number }[],
): number {
	throw new Error("002: not built yet");
}
