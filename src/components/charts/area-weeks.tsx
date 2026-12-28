import type { Candidate } from "#/domain/types";
import type { ProgressView } from "#/lib/views";
import { formatPoints } from "../format";
import { CANDIDATE_LABEL, CANDIDATES } from "../labels";
import { linearScale, linePath } from "./scale";

const W = 160;
const H = 36;

/**
 * Each candidate's cost per week (`progress.area-history`) as small
 * multiples on one shared scale: six lines in one chart do not read on a
 * phone. Lower is better.
 */
export function AreaWeeks({ weeks }: { weeks: ProgressView["areaWeeks"] }) {
	if (weeks.length === 0)
		return (
			<p className="text-sm text-ink-soft" data-testid="area-weeks-empty">
				Weekly costs appear once Games are analysed.
			</p>
		);
	const max = Math.max(
		1,
		...weeks.flatMap((w) => CANDIDATES.map((c) => w.costs[c])),
	);
	const x = linearScale([0, Math.max(1, weeks.length - 1)], [2, W - 2]);
	const y = linearScale([0, max], [H - 2, 2]);
	const latest = weeks.at(-1);
	return (
		<div className="flex flex-col gap-1" data-testid="area-weeks">
			<p className="num text-xs text-ink-soft">
				{weeks.length} {weeks.length === 1 ? "week" : "weeks"}, from{" "}
				{weeks[0]?.weekStart.slice(0, 10)} to {latest?.weekStart.slice(0, 10)}.
				Points of win chance lost per Game; lower is better.
			</p>
			<ul className="flex flex-col divide-y divide-rule">
				{CANDIDATES.map((c: Candidate) => (
					<li
						key={c}
						className="grid grid-cols-[7.5rem_1fr_3rem] items-center gap-2 py-2"
						data-testid="area-week-row"
						data-candidate={c}
					>
						<span className="text-sm">{CANDIDATE_LABEL[c]}</span>
						<svg
							viewBox={`0 0 ${W} ${H}`}
							className="h-9 w-full text-ink"
							role="img"
							aria-label={`${CANDIDATE_LABEL[c]} cost per week, latest ${formatPoints(latest?.costs[c] ?? 0)}`}
							preserveAspectRatio="none"
						>
							<line
								x1={0}
								x2={W}
								y1={H - 2}
								y2={H - 2}
								style={{ stroke: "var(--rule)" }}
							/>
							<path
								d={linePath(weeks.map((w, i) => [x(i), y(w.costs[c])]))}
								fill="none"
								stroke="currentColor"
								strokeWidth={1.5}
								vectorEffect="non-scaling-stroke"
							/>
							{weeks.map((w, i) => (
								<circle
									key={w.weekStart}
									data-week={w.weekStart}
									cx={x(i)}
									cy={y(w.costs[c])}
									r={weeks.length > 20 ? 0 : 1.6}
									fill="currentColor"
								/>
							))}
						</svg>
						<span className="num text-right text-sm">
							{formatPoints(latest?.costs[c] ?? 0)}
						</span>
					</li>
				))}
			</ul>
		</div>
	);
}
