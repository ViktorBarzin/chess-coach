/**
 * The little geometry the inline SVG charts need. No chart library: two
 * charts do not justify one.
 */

/** A linear map from `domain` to `range`; a flat domain maps to the range's middle. */
export function linearScale(
	[d0, d1]: [number, number],
	[r0, r1]: [number, number],
): (value: number) => number {
	if (d0 === d1) return () => (r0 + r1) / 2;
	const k = (r1 - r0) / (d1 - d0);
	return (value) => r0 + (value - d0) * k;
}

/** Round tick values from below `min` to above `max`, about `count` steps. */
export function niceTicks(min: number, max: number, count: number): number[] {
	if (min === max) return [min];
	const raw = (max - min) / count;
	const magnitude = 10 ** Math.floor(Math.log10(raw));
	const step =
		[1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= raw) ??
		10 * magnitude;
	const start = Math.floor(min / step) * step;
	const ticks: number[] = [];
	for (let t = start; t < max + step; t += step) {
		ticks.push(Number(t.toFixed(10)));
		if (t >= max) break;
	}
	return ticks;
}

/** An SVG path through the points, in order. */
export function linePath(points: [number, number][]): string {
	return points
		.map(([x, y], i) => `${i === 0 ? "M" : "L"}${round(x)},${round(y)}`)
		.join("");
}

function round(n: number): number {
	return Math.round(n * 100) / 100;
}
