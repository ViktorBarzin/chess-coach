import { parseDrillId } from "#/domain/drill-id";
import type { SessionItem, SessionReason } from "#/domain/training-types";
import { type ItemKey, keyId } from "./session-state";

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

/**
 * Today's Drills in order: what is done, what is on the board, what is
 * left. A fold opened from the Session header; the list scrolls inside its
 * own panel, over the board, so the page never scrolls (`layout.no-scroll`).
 */
export function SessionList({
	items,
	current,
	estimate,
}: {
	items: readonly SessionItem[];
	current: ItemKey | null;
	estimate: string;
}) {
	return (
		<details className="group" data-testid="session-list">
			<summary
				className="flex size-11 cursor-pointer list-none items-center justify-center rounded-md text-ink-soft hover:bg-well [&::-webkit-details-marker]:hidden"
				aria-label="Today's Drills"
				data-testid="session-list-toggle"
			>
				<svg
					viewBox="0 0 24 24"
					className="size-5"
					fill="none"
					stroke="currentColor"
					strokeWidth="2"
					strokeLinecap="round"
					aria-hidden="true"
				>
					<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
				</svg>
			</summary>
			<div className="absolute inset-x-0 top-full z-20 mt-1 flex max-h-[60dvh] flex-col rounded-md border border-rule bg-background shadow-lg">
				<p
					className="num shrink-0 border-b border-rule px-3 py-2 text-sm text-ink-soft"
					data-testid="session-estimate"
				>
					{estimate}
				</p>
				<ol className="min-h-0 overflow-y-auto px-3 text-sm">
					{items.map((item) => {
						const kind = parseDrillId(item.drillId)?.kind;
						const isCurrent =
							current !== null && keyId(current) === keyId(item);
						return (
							<li
								key={keyId(item)}
								className="flex justify-between gap-3 border-b border-rule py-2 last:border-b-0"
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
			</div>
		</details>
	);
}
