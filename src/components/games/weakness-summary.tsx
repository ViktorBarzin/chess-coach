/**
 * What one Game cost in each Weakness Area against the Player's usual
 * (005 `report.weakness-summary`): this Game's points of win chance per
 * area, and the per-Game average over the last 100 Analysed Games from 10
 * Games on. The same measure picks the Focus, so the two agree.
 */
import type { GameReportView } from "#/client/replica/views";
import { CANDIDATES } from "#/domain/types";
import { formatPoints } from "../format";
import { CANDIDATE_LABEL } from "../labels";

export function WeaknessSummary({
	weakness,
}: {
	weakness: NonNullable<GameReportView["weakness"]>;
}) {
	const { game, average } = weakness;
	const max = Math.max(
		1,
		...CANDIDATES.map((c) => Math.max(game[c], average?.[c] ?? 0)),
	);
	const rows = [...CANDIDATES].sort((a, b) => game[b] - game[a]);
	return (
		<section className="flex flex-col gap-3" data-testid="game-weakness">
			<p className="text-sm text-ink-soft" data-testid="game-weakness-basis">
				{average
					? `Points of win chance this Game cost, against your average per Game over your last ${weakness.games} Analysed Games.`
					: `Points of win chance this Game cost. The comparison with your usual starts at 10 Analysed Games; you have ${weakness.games}.`}
			</p>
			<ul className="flex flex-col gap-2.5">
				{rows.map((c) => (
					<li
						key={c}
						className="flex flex-col gap-1"
						data-testid="game-weakness-row"
						data-candidate={c}
					>
						<div className="flex items-baseline justify-between gap-3 text-sm">
							<span>{CANDIDATE_LABEL[c]}</span>
							<span className="num">
								<span className="font-semibold" data-testid="game-cost">
									{formatPoints(game[c])}
								</span>
								{average ? (
									<span className="text-ink-soft">
										{" "}
										vs{" "}
										<span data-testid="average-cost">
											{formatPoints(average[c])}
										</span>
									</span>
								) : null}
							</span>
						</div>
						<div className="relative h-2 rounded-sm bg-well">
							<div
								className="h-2 rounded-sm bg-ink/70"
								style={{ width: `${(100 * game[c]) / max}%` }}
							/>
							{average ? (
								<div
									aria-hidden="true"
									className="absolute -top-0.5 h-3 w-0.5 bg-brass"
									style={{ left: `${(100 * average[c]) / max}%` }}
								/>
							) : null}
						</div>
					</li>
				))}
			</ul>
		</section>
	);
}
