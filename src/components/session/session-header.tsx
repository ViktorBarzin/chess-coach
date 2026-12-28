import type { SessionPlan } from "#/domain/training-types";
import { estimateMinutes, progressOf } from "./session-state";

/** The estimate in minutes and how far the Player is (`session.time-budget`). */
export function SessionHeader({ plan }: { plan: SessionPlan }) {
	const { answered, total } = progressOf(plan.items);
	const minutes = estimateMinutes(plan.estimatedSeconds);
	return (
		<section className="flex flex-col gap-2">
			<p className="num text-ink-soft" data-testid="session-estimate">
				{total} {total === 1 ? "Drill" : "Drills"}, about {minutes}{" "}
				{minutes === 1 ? "minute" : "minutes"}
			</p>
			<div
				role="progressbar"
				aria-label="Drills answered"
				aria-valuemin={0}
				aria-valuemax={total}
				aria-valuenow={answered}
				data-testid="session-progress"
				data-answered={answered}
				data-total={total}
				className="relative h-2 overflow-hidden rounded-sm bg-well"
			>
				<div
					className="absolute inset-y-0 left-0 bg-board-dark transition-[width] duration-300"
					style={{ width: total > 0 ? `${(100 * answered) / total}%` : "0%" }}
				/>
			</div>
		</section>
	);
}
