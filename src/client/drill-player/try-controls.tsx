/**
 * The Try controls both players share (spec 002 `solve.hint`,
 * `solve.reset`, `solve.show-answer`; spec 003 `opening-drill.hint`,
 * `opening-drill.reset`, `opening-drill.show-answer`): one row of Hint,
 * Reset and Show answer, each at least 44 px high
 * (`layout.actions-reachable`). Client-safe.
 *
 * Board contract for both players: the `drill-board` div carries
 * `data-hint-from` and `data-hint-to`, each the square a Hint shows or ""
 * when it shows none.
 */
import type { CSSProperties } from "react";

import { Button } from "#/components/ui/button";
import type { HintStep } from "#/domain/training-types";
import { cn } from "#/lib/utils";

/**
 * The verdict's reason when the move was found after a wrong first Try
 * (spec 002 `solve.first-try`, spec 003 `opening-drill.solve`).
 */
export const FIRST_TRY_WRONG =
	"Your first Try was not the best move, so this counts as Not solved.";

/** Every button of the Drill page's rows: a 44 px tap target. */
export const ROW_BUTTON = "h-11 min-w-11 flex-1 rounded-lg text-[15px]";

export function TryControls(props: {
	hints: HintStep;
	canHint: boolean;
	canReset: boolean;
	canShow: boolean;
	onHint: () => void;
	onReset: () => void;
	onShowAnswer: () => void;
}) {
	return (
		<>
			<Button
				variant="secondary"
				className={ROW_BUTTON}
				data-testid="drill-hint"
				data-steps={props.hints}
				disabled={props.hints >= 2 || !props.canHint}
				onClick={props.onHint}
			>
				Hint
				<span className="flex gap-0.5" aria-hidden="true">
					{[1, 2].map((n) => (
						<i
							key={n}
							className={cn(
								"block size-1.5 rounded-full border border-current",
								props.hints >= n && "bg-current",
							)}
						/>
					))}
				</span>
			</Button>
			<Button
				variant="secondary"
				className={ROW_BUTTON}
				data-testid="drill-reset"
				disabled={!props.canReset}
				onClick={props.onReset}
			>
				Reset
			</Button>
			<Button
				variant="outline"
				className={ROW_BUTTON}
				data-testid="drill-show-answer"
				disabled={!props.canShow}
				onClick={props.onShowAnswer}
			>
				Show answer
			</Button>
		</>
	);
}

/** Hint step 1 rings the from-square; step 2 also rings the to-square. */
export function hintSquareStyles(
	move: { from: string; to: string } | null,
	steps: HintStep,
): Record<string, CSSProperties> {
	const styles: Record<string, CSSProperties> = {};
	if (move === null || steps === 0) return styles;
	styles[move.from] = { boxShadow: "inset 0 0 0 4px var(--gain)" };
	if (steps === 2)
		styles[move.to] = { boxShadow: "inset 0 0 0 4px var(--gain)" };
	return styles;
}
