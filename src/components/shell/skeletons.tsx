/**
 * Placeholders with the sizes of what they stand for, so nothing moves when
 * it arrives (`layout.placeholders`, `layout.no-shift`). No text.
 */
import { cn } from "#/lib/utils";

/** The board's square, as wide as its container. */
export function BoardSkeleton({ className }: { className?: string }) {
	return (
		<div
			data-testid="board-skeleton"
			aria-hidden="true"
			className={cn("aspect-square w-full animate-pulse bg-muted", className)}
		/>
	);
}

/** One row of buttons, each 44 px tall (`layout.actions-reachable`). */
export function ControlsSkeleton({
	buttons = 3,
	className,
}: {
	buttons?: number;
	className?: string;
}) {
	return (
		<div
			data-testid="controls-skeleton"
			aria-hidden="true"
			className={cn("flex w-full gap-2", className)}
		>
			{Array.from({ length: buttons }, (_, i) => (
				<div
					// The row is fixed: its blocks never reorder.
					// biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
					key={i}
					className="h-11 flex-1 animate-pulse rounded-md bg-muted"
				/>
			))}
		</div>
	);
}

/** A panel of text lines. */
export function PanelSkeleton({
	lines = 3,
	className,
}: {
	lines?: number;
	className?: string;
}) {
	return (
		<div
			data-testid="panel-skeleton"
			aria-hidden="true"
			className={cn("flex w-full flex-col gap-2", className)}
		>
			{Array.from({ length: lines }, (_, i) => (
				<div
					// biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
					key={i}
					className="h-4 animate-pulse rounded bg-muted last:w-2/3"
				/>
			))}
		</div>
	);
}
