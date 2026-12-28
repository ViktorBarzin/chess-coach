/** A chess.com time control in centiseconds. */
export interface TimeControl {
	baseCs: number;
	incCs: number;
}

/**
 * A chess.com time control such as "180+2" or "600" (seconds) in
 * centiseconds. Daily controls ("1/86400") and anything else give null.
 */
export function parseTimeControl(tc: string): TimeControl | null {
	const match = /^(\d+)(?:\+(\d+))?$/.exec(tc.trim());
	if (!match) return null;
	return {
		baseCs: Number(match[1]) * 100,
		incCs: Number(match[2] ?? 0) * 100,
	};
}

/**
 * The mover's clock before move `ply` and the time spent on it.
 * `clocksCs[p]` is the mover's clock after move p, from `[%clk]`. The clock
 * before a move is the same side's clock after its previous move, or the
 * starting clock for its first move. Time spent adds back the increment and
 * is never below 0. Null when the time control has no clock or `ply` has no
 * clock reading.
 */
export function clockSpan(
	clocksCs: number[],
	tc: string,
	ply: number,
): { leftBeforeCs: number; spentCs: number } | null {
	const control = parseTimeControl(tc);
	const after = clocksCs[ply];
	if (!control || after === undefined) return null;
	const leftBeforeCs = ply >= 2 ? clocksCs[ply - 2] : control.baseCs;
	if (leftBeforeCs === undefined) return null;
	return {
		leftBeforeCs,
		spentCs: Math.max(0, leftBeforeCs - after + control.incCs),
	};
}
