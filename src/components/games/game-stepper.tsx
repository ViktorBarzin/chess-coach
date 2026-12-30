/**
 * The Game on a board the Player steps through (005 `report.board`): Start,
 * Back, Forward and End, and at a Mistake's position the move played (red)
 * and the engine's best move (green) with the win chance it lost
 * (`report.mistakes`). The board takes the height left, so the report stays
 * one screen (`outcome.report-one-screen`).
 */
import { useMemo } from "react";

import type { GameReportView } from "#/client/replica/views";
import { Board } from "../board";
import { formatPoints, moveNumber, uciToSan } from "../format";
import { Button } from "../ui/button";
import { reportBoard, stepFrom } from "./report-board";

export function GameStepper({
	report,
	ply,
	onPly,
}: {
	report: GameReportView;
	ply: number;
	onPly: (ply: number) => void;
}) {
	const board = useMemo(
		() => reportBoard(report),
		// The moves and Mistakes change only when the bundle does.
		[report],
	);
	const { steps } = board;
	const fen = board.fenAt(ply);
	const mistake = board.mistakeAt(ply);
	const first = steps[0] ?? 0;
	const last = steps.at(-1) ?? 0;
	const lastMove = board.lastMoveAt(ply);
	const lastSan =
		lastMove !== null && ply > 0
			? uciToSan(board.fenAt(ply - 1), [lastMove])[0]
			: undefined;
	return (
		<div className="flex min-h-0 flex-1 flex-col gap-2">
			<div className="relative min-h-40 flex-1 [container-type:size]">
				<div
					className="mx-auto w-[min(100cqw,100cqh)]"
					data-testid="report-board"
					data-fen={fen}
					data-ply={ply}
				>
					<Board
						id={`report-${report.row.gameId}`}
						fen={fen}
						orientation={report.row.colour}
						played={mistake?.played}
						best={mistake?.best}
					/>
				</div>
			</div>
			<div className="flex h-11 shrink-0 items-center gap-1.5">
				<Button
					variant="outline"
					size="icon"
					aria-label="Start"
					data-testid="report-start"
					disabled={ply === first}
					onClick={() => onPly(first)}
				>
					«
				</Button>
				<Button
					variant="outline"
					size="icon"
					aria-label="Back"
					data-testid="report-back"
					disabled={ply === first}
					onClick={() => onPly(stepFrom(steps, ply, -1))}
				>
					‹
				</Button>
				<span
					className="num min-w-0 flex-1 truncate text-center text-sm"
					data-testid="report-move"
				>
					{report.moves === null
						? `Mistake ${steps.indexOf(ply) + 1} of ${steps.length}`
						: ply === 0
							? "Start"
							: `${moveNumber(board.fenAt(ply - 1))} ${lastSan ?? lastMove}`}
				</span>
				<Button
					variant="outline"
					size="icon"
					aria-label="Forward"
					data-testid="report-forward"
					disabled={ply === last}
					onClick={() => onPly(stepFrom(steps, ply, 1))}
				>
					›
				</Button>
				<Button
					variant="outline"
					size="icon"
					aria-label="End"
					data-testid="report-end"
					disabled={ply === last}
					onClick={() => onPly(last)}
				>
					»
				</Button>
			</div>
			<p
				className="num flex h-11 shrink-0 flex-col justify-center text-sm leading-5"
				data-testid="report-mistake"
				data-ply={mistake?.ply}
			>
				{mistake ? <MistakeLine fen={fen} mistake={mistake} /> : null}
			</p>
		</div>
	);
}

function MistakeLine({
	fen,
	mistake,
}: {
	fen: string;
	mistake: GameReportView["mistakes"][number];
}) {
	const [played] = uciToSan(fen, [mistake.played]);
	const [best] = uciToSan(fen, [mistake.best]);
	return (
		<>
			<span>
				<span className="font-semibold" data-testid="report-played">
					{moveNumber(fen)} {played ?? mistake.played}?
				</span>{" "}
				<span className="text-ink-soft">Better </span>
				<span className="font-semibold text-gain" data-testid="report-best">
					{best ?? mistake.best}
				</span>
			</span>
			<span className="text-ink-soft">
				Win chance {formatPoints(mistake.winBefore)} to{" "}
				{formatPoints(mistake.winAfter)},{" "}
				<span className="text-loss" data-testid="report-loss">
					-{formatPoints(mistake.loss)}
				</span>
			</span>
		</>
	);
}
