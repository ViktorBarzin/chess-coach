import type { TimeClass } from "#/domain/types";
import type { ProgressView } from "#/lib/views";
import { linearScale, linePath, niceTicks } from "./scale";

type Point = ProgressView["ratings"][number]["points"][number];

const W = 360;
const H = 180;
const PAD = { top: 12, right: 12, bottom: 22, left: 40 };
const LABEL: Record<TimeClass, string> = { blitz: "Blitz", rapid: "Rapid" };

/**
 * One time class's rating after each Game (`progress.rating-history`), with
 * the Player's target as a brass line and the distance to it
 * (`progress.target-rating`). Inline SVG, scaled to the column's width.
 */
export function RatingChart({
	timeClass,
	points,
	target,
}: {
	timeClass: TimeClass;
	points: Point[];
	target: number | null;
}) {
	const latest = points.at(-1)?.rating ?? null;
	const ratings = points.map((p) => p.rating);
	if (target !== null) ratings.push(target);
	const ticks = niceTicks(Math.min(...ratings), Math.max(...ratings), 4);
	const y = linearScale(
		[ticks[0] ?? 0, ticks.at(-1) ?? 0],
		[H - PAD.bottom, PAD.top],
	);
	const times = points.map((p) => Date.parse(p.at));
	const x = linearScale(
		[Math.min(...times), Math.max(...times)],
		[PAD.left, W - PAD.right],
	);
	const coords = points.map(
		(p) => [x(Date.parse(p.at)), y(p.rating)] as [number, number],
	);
	const first = points[0]?.at.slice(0, 10);
	const last = points.at(-1)?.at.slice(0, 10);

	return (
		<figure className="flex flex-col gap-2" data-testid={`rating-${timeClass}`}>
			<figcaption className="flex items-baseline justify-between gap-3">
				<h3 className="text-base">{LABEL[timeClass]}</h3>
				{latest !== null ? (
					<span
						className="num text-2xl font-semibold"
						data-testid={`rating-${timeClass}-latest`}
					>
						{latest}
					</span>
				) : null}
			</figcaption>
			{points.length === 0 ? (
				<p className="text-sm text-ink-soft">No {timeClass} Games yet.</p>
			) : (
				<svg
					viewBox={`0 0 ${W} ${H}`}
					className="h-auto w-full text-ink"
					role="img"
					aria-label={`${LABEL[timeClass]} rating over time, ${points.length} Games, latest ${latest}`}
				>
					{ticks.map((t) => (
						<g key={t}>
							<line
								x1={PAD.left}
								x2={W - PAD.right}
								y1={y(t)}
								y2={y(t)}
								style={{ stroke: "var(--rule)" }}
								strokeWidth={1}
							/>
							<text
								x={PAD.left - 6}
								y={y(t)}
								dy="0.32em"
								textAnchor="end"
								fontSize={10}
								style={{ fill: "var(--ink-soft)" }}
								className="num"
							>
								{t}
							</text>
						</g>
					))}
					{target !== null ? (
						<line
							data-testid={`target-${timeClass}-line`}
							x1={PAD.left}
							x2={W - PAD.right}
							y1={y(target)}
							y2={y(target)}
							style={{ stroke: "var(--brass)" }}
							strokeWidth={1.5}
							strokeDasharray="5 4"
						/>
					) : null}
					<path
						d={linePath(coords)}
						fill="none"
						stroke="currentColor"
						strokeWidth={1.75}
						strokeLinejoin="round"
						strokeLinecap="round"
					/>
					{coords.map(([cx, cy], i) => (
						<circle
							key={points[i]?.gameId}
							data-point
							cx={cx}
							cy={cy}
							r={points.length > 60 ? 1.2 : 2.2}
							fill="currentColor"
						/>
					))}
					<text
						x={PAD.left}
						y={H - 6}
						fontSize={10}
						style={{ fill: "var(--ink-soft)" }}
					>
						{first}
					</text>
					<text
						x={W - PAD.right}
						y={H - 6}
						fontSize={10}
						textAnchor="end"
						style={{ fill: "var(--ink-soft)" }}
					>
						{last}
					</text>
				</svg>
			)}
			{target !== null ? (
				<p className="num text-sm" data-testid={`target-${timeClass}`}>
					<span className="text-brass">Target {target}: </span>
					{latest === null
						? "play a Game to see the distance"
						: latest >= target
							? `reached, ${latest - target} above ${target}`
							: `${target - latest} to go to ${target}`}
				</p>
			) : null}
		</figure>
	);
}
