import type { ReactNode } from "react";
import type { SessionPlan } from "#/domain/training-types";
import { LastSync } from "../replica";
import { SessionList } from "./session-list";
import {
	estimateMinutes,
	type ItemKey,
	keyId,
	progressOf,
} from "./session-state";

/**
 * "Drill n of m", the progress bar and the fold with today's Drills (mock
 * A). Counts change their text in place; the header keeps its height
 * (`layout.no-shift`).
 */
export function SessionHeader({
	plan,
	current,
	note,
}: {
	plan: SessionPlan;
	current: ItemKey | null;
	/** Small text by the count: the Answer's save; when absent, the last sync. */
	note?: ReactNode;
}) {
	const { answered, total } = progressOf(plan.items);
	const minutes = estimateMinutes(plan.estimatedSeconds);
	const at = current
		? plan.items.findIndex((i) => keyId(i) === keyId(current)) + 1
		: 0;
	const estimate = `${total} ${total === 1 ? "Drill" : "Drills"}, about ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
	return (
		<section className="relative flex shrink-0 flex-col">
			<div className="flex h-11 items-center gap-2">
				<h1 className="shrink-0 text-[17px] font-semibold tracking-tight">
					Today's Session
				</h1>
				{/* The Answer's save while there is one, else when the device last
				    synced (004 offline.shows-last-sync). */}
				<div className="min-w-0 flex-1 truncate text-right text-xs">
					{note ?? <LastSync />}
				</div>
				<p
					className="num shrink-0 text-sm text-ink-soft"
					data-testid="session-count"
				>
					{at > 0 ? `Drill ${at} of ${total}` : `${answered} of ${total}`}
				</p>
				<SessionList items={plan.items} current={current} estimate={estimate} />
			</div>
			<div
				role="progressbar"
				aria-label="Drills answered"
				aria-valuemin={0}
				aria-valuemax={total}
				aria-valuenow={answered}
				data-testid="session-progress"
				data-answered={answered}
				data-total={total}
				className="relative h-1 overflow-hidden rounded-sm bg-well"
			>
				<div
					className="absolute inset-y-0 left-0 bg-board-dark transition-[width] duration-300"
					style={{ width: total > 0 ? `${(100 * answered) / total}%` : "0%" }}
				/>
			</div>
		</section>
	);
}
