/**
 * Tabs inside a page (002 `layout.no-scroll`): content that does not fit
 * one screen goes in tabs, and the open tab's panel takes the height left
 * and scrolls inside. Every panel stays mounted, hidden when not open, so
 * a half-filled form keeps its draft when the Player looks at another tab.
 */
import { type KeyboardEvent, type ReactNode, useId, useState } from "react";

import { cn } from "#/lib/utils";

export interface TabItem<K extends string> {
	key: K;
	label: string;
	content: ReactNode;
	disabled?: boolean;
}

export function Tabs<K extends string>({
	label,
	items,
	value,
	initial,
	onChange,
	testId,
	className,
	panelClassName,
}: {
	/** The accessible name of the tab list. */
	label: string;
	items: readonly TabItem<K>[];
	/** The open tab, when the caller keeps it (in the URL, say). */
	value?: K;
	/** The tab open first, when the Tabs keep it. Defaults to the first. */
	initial?: K;
	onChange?: (key: K) => void;
	testId?: string;
	className?: string;
	panelClassName?: string;
}) {
	const id = useId();
	const [own, setOwn] = useState<K | undefined>(initial);
	const open = value ?? own ?? items[0]?.key;
	const pick = (key: K) => {
		setOwn(key);
		onChange?.(key);
	};
	const enabled = items.filter((i) => !i.disabled);
	function onKeyDown(event: KeyboardEvent) {
		const step =
			event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
		if (step === 0 || enabled.length === 0) return;
		event.preventDefault();
		const at = enabled.findIndex((i) => i.key === open);
		const next =
			enabled[(at + step + enabled.length) % enabled.length]?.key ?? open;
		if (next !== undefined) {
			pick(next);
			document.getElementById(`${id}-tab-${next}`)?.focus();
		}
	}
	return (
		<div
			className={cn("flex min-h-0 flex-1 flex-col gap-2", className)}
			data-testid={testId}
		>
			<div
				role="tablist"
				aria-label={label}
				className="flex shrink-0 gap-1 rounded-lg bg-well p-1"
				onKeyDown={onKeyDown}
			>
				{items.map((item) => {
					const selected = item.key === open;
					return (
						<button
							key={item.key}
							id={`${id}-tab-${item.key}`}
							type="button"
							role="tab"
							aria-selected={selected}
							aria-controls={`${id}-panel-${item.key}`}
							tabIndex={selected ? 0 : -1}
							disabled={item.disabled}
							data-testid={testId ? `${testId}-tab-${item.key}` : undefined}
							onClick={() => pick(item.key)}
							className={cn(
								"min-h-11 flex-1 rounded-md px-2 text-sm font-semibold whitespace-nowrap disabled:opacity-40",
								selected ? "bg-paper text-ink shadow-xs" : "text-ink-soft",
							)}
						>
							{item.label}
						</button>
					);
				})}
			</div>
			{items.map((item) => (
				<div
					key={item.key}
					id={`${id}-panel-${item.key}`}
					role="tabpanel"
					aria-labelledby={`${id}-tab-${item.key}`}
					hidden={item.key !== open}
					data-testid={testId ? `${testId}-panel-${item.key}` : undefined}
					className={cn(
						"min-h-0 flex-1 overflow-y-auto overscroll-contain",
						panelClassName,
					)}
				>
					{item.content}
				</div>
			))}
		</div>
	);
}
