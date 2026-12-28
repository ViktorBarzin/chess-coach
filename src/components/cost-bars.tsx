import type { Candidate } from "#/domain/types";
import { formatPoints } from "./format";
import { CANDIDATE_LABEL } from "./labels";

/**
 * Candidates' costs as bars, highest first, like an engine's evaluation bar
 * laid on its side. `highlight` marks the Focus (`focus.explains`).
 */
export function CostBars({
	costs,
	highlight,
	link,
}: {
	costs: { candidate: Candidate; cost: number; mistakes?: number }[];
	highlight?: Candidate | null;
	/** Wraps a row's label in a link, e.g. to the Mistakes behind it. */
	link?: (candidate: Candidate, children: React.ReactNode) => React.ReactNode;
}) {
	const sorted = [...costs].sort((a, b) => b.cost - a.cost);
	const max = Math.max(1, ...sorted.map((c) => c.cost));
	return (
		<ul className="flex flex-col gap-3">
			{sorted.map(({ candidate, cost, mistakes }) => {
				const on = candidate === highlight;
				const label = (
					<span className={on ? "font-semibold" : undefined}>
						{CANDIDATE_LABEL[candidate]}
					</span>
				);
				return (
					<li
						key={candidate}
						data-testid="cost-row"
						data-candidate={candidate}
						data-highlight={on ? "true" : "false"}
						className="flex flex-col gap-1"
					>
						<div className="flex items-baseline justify-between gap-3">
							{link ? link(candidate, label) : label}
							<span className="num text-sm">
								<span className={on ? "font-semibold text-brass" : undefined}>
									{formatPoints(cost)}
								</span>
								<span className="text-ink-soft"> pts per Game</span>
							</span>
						</div>
						<div className="h-2 rounded-sm bg-well">
							<div
								className={
									on ? "h-2 rounded-sm bg-brass" : "h-2 rounded-sm bg-ink/70"
								}
								style={{ width: `${(100 * cost) / max}%` }}
							/>
						</div>
						{mistakes !== undefined ? (
							<span className="num text-xs text-ink-soft">
								{mistakes} {mistakes === 1 ? "Mistake" : "Mistakes"}
							</span>
						) : null}
					</li>
				);
			})}
		</ul>
	);
}
