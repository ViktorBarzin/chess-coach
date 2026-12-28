import { parseDrillId } from "#/domain/drill-id";
import type { SessionItem, SessionReason } from "#/domain/training-types";
import type { ItemKey } from "./session-state";

const REASON_LABEL: Record<SessionReason, string> = {
	due: "Due",
	new: "New",
	focus: "Focus",
	retry: "Again",
};

const KIND_LABEL = {
	mistake: "Your Mistake",
	puzzle: "Puzzle",
	opening: "Opening",
} as const;

/** Today's Drills in order: what is done, what is on the board, what is left. */
export function SessionList({
	items,
	current,
}: {
	items: readonly SessionItem[];
	current: ItemKey | null;
}) {
	if (items.length === 0) return null;
	return (
		<details className="text-sm">
			<summary className="cursor-pointer text-ink-soft">Today's Drills</summary>
			<ol className="mt-2 flex flex-col divide-y divide-rule border-y border-rule">
				{items.map((item) => {
					const kind = parseDrillId(item.drillId)?.kind;
					const isCurrent =
						current?.drillId === item.drillId && current.reason === item.reason;
					return (
						<li
							key={`${item.drillId}/${item.reason}`}
							className="flex justify-between gap-3 py-1.5"
							data-testid="session-item"
							data-drill-id={item.drillId}
							data-reason={item.reason}
							data-answered={String(item.answered)}
							aria-current={isCurrent ? "step" : undefined}
						>
							<span className={isCurrent ? "font-semibold" : undefined}>
								{kind ? KIND_LABEL[kind] : item.drillId}
							</span>
							<span className="text-ink-soft">
								{REASON_LABEL[item.reason]}
								{item.answered ? ", answered" : ""}
							</span>
						</li>
					);
				})}
			</ol>
		</details>
	);
}
