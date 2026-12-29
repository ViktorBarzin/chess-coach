/**
 * The Try controls both players share (spec 002 `solve.hint`,
 * `solve.reset`, `solve.show-answer`; spec 003 `opening-drill.hint`,
 * `opening-drill.reset`, `opening-drill.show-answer`). Client-safe.
 *
 * Board contract for both players: the `drill-board` div carries
 * `data-hint-from` and `data-hint-to`, each the square a Hint shows or ""
 * when it shows none.
 */
import type { CSSProperties, ReactNode } from "react";

import { Button } from "#/components/ui/button";
import type { HintStep } from "#/domain/training-types";

/**
 * The verdict's reason when the move was found after a wrong first Try
 * (spec 002 `solve.first-try`, spec 003 `opening-drill.solve`).
 */
export const FIRST_TRY_WRONG =
	"Your first Try was not the best move, so this counts as Not solved.";

export function TryControls(props: {
	/** "Not the best move. Try again." and the like; null shows none. */
	message: string | null;
	note?: ReactNode;
	hints: HintStep;
	canHint: boolean;
	canReset: boolean;
	canShow: boolean;
	onHint: () => void;
	onReset: () => void;
	onShowAnswer: () => void;
}) {
	return (
		<div className="flex flex-col gap-2">
			{props.message !== null ? (
				<output
					className="block font-book text-loss"
					data-testid="drill-try-message"
				>
					{props.message}
				</output>
			) : null}
			{props.note}
			<div className="flex flex-wrap gap-2">
				<Button
					variant="outline"
					data-testid="drill-hint"
					data-steps={props.hints}
					disabled={props.hints >= 2 || !props.canHint}
					onClick={props.onHint}
				>
					Hint
				</Button>
				<Button
					variant="outline"
					data-testid="drill-reset"
					disabled={!props.canReset}
					onClick={props.onReset}
				>
					Reset
				</Button>
				<Button
					variant="outline"
					data-testid="drill-show-answer"
					disabled={!props.canShow}
					onClick={props.onShowAnswer}
				>
					Show answer
				</Button>
			</div>
		</div>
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
