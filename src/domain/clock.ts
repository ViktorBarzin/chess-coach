/**
 * Skeleton stub: the owner of this file replaces it. The exports are the
 * shape other modules compile against.
 */
/** Clock after each move in centiseconds from the PGN's `[%clk]` comments, or null when absent. */
export function parseClocks(_pgn: string): number[] | null {
	throw new Error("not implemented");
}

/** Time spent on each move in centiseconds, with the increment from `timeControl`. */
export function timeSpentCs(
	_clocksCs: number[],
	_timeControl: string,
): number[] {
	throw new Error("not implemented");
}

/** The starting clock in centiseconds from a chess.com time control such as "180+2". */
export function baseTimeCs(_timeControl: string): number {
	throw new Error("not implemented");
}
