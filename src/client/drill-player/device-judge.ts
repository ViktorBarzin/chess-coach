/**
 * Judging Combination moves off the stored line with the device engine
 * (plan 002, "Combination"; ADR 0004). Each search runs to JUDGE_NODES.
 */
import type { Score } from "#/domain/types";
import type { Engine } from "../engine/engine";

/** A finished search of one off-line position, the Player to move. */
export interface DeviceSearch {
	fen: string;
	/** The engine's best move: Hint and Show answer point at it. */
	best: string | null;
	/** From White's side. */
	score: Score;
	/** Starts with `best`. */
	pv: string[];
}

/** Starts the search of `fen` while the Player thinks. */
export function searchPosition(
	_engine: Engine,
	_fen: string,
): Promise<DeviceSearch> {
	throw new Error("not built yet");
}

/** `combo.within-5-points` off the line: `played` against the search's best move. */
export function judgeDeviceMove(
	_engine: Engine,
	_search: DeviceSearch,
	_played: string,
): Promise<{ right: boolean; best: boolean; gap: number }> {
	throw new Error("not built yet");
}

/** The opponent's reply in `fen` (after the Player's right move), or null when it has none. */
export function deviceReply(
	_engine: Engine,
	_fen: string,
): Promise<string | null> {
	throw new Error("not built yet");
}

/** `review.continuation`: the engine's line from `fen`, cut to REVIEW_DEVICE_PLIES. */
export function deviceContinuation(
	_engine: Engine,
	_fen: string,
): Promise<string[]> {
	throw new Error("not built yet");
}
