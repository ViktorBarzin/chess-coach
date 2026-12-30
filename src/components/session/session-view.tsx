import { useCallback } from "react";
import {
	DrillFrame,
	type FrameView,
	useDrillPlayer,
} from "#/client/drill-player";
import { useLinePlayer } from "#/client/drill-player/line";
import { ROW_BUTTON } from "#/client/drill-player/try-controls";
import { BackfillPanel } from "#/components/backfill-panel";
import { NeedsConnectionNote, useOnline } from "#/components/connection";
import { ControlsSkeleton, PanelSkeleton } from "#/components/shell/skeletons";
import { Button } from "#/components/ui/button";
import { useBackfill } from "#/components/use-coach";
import type { AnswerPayload } from "#/domain/training-types";
import { cn } from "#/lib/utils";
import { SessionHeader } from "./session-header";
import { estimateMinutes, keyId, progressOf } from "./session-state";
import { useHeld, useTrainingSession } from "./use-training-session";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/**
 * Today's Session on one screen (`layout.no-scroll`): the header with the
 * Drill count, then one frame that holds the Drill on the board, the start
 * screen, or the done screen with more for the Focus (`session.*`). The
 * frame and its board stay mounted through all of them
 * (`layout.no-shift`); a board that is not ready yet shows a placeholder of
 * its size (`layout.placeholders`). Before the first Game is Analysed the
 * Backfill bar sits above a Session of Puzzle Drills
 * (`firstrun.puzzle-session`).
 */
export function SessionView() {
	const session = useTrainingSession();
	const backfill = useBackfill(true);
	const online = useOnline();
	const { view, plan, current } = session;
	const { onAnswer } = session;
	const key = current ? keyId(current.key) : null;
	const lineKey = current?.line
		? `${current.line.run}/${current.line.index}`
		: null;

	const answer = useCallback(
		(a: AnswerPayload) => {
			if (current) onAnswer(current.key, a);
		},
		[current, onAnswer],
	);
	const drillFrame = useDrillPlayer(
		current?.drill && key && view
			? {
					key,
					drill: current.drill,
					focus: view.focus,
					winningLine: view.winningLine,
					onAnswer: answer,
					onNext: session.onNext,
				}
			: null,
	);
	const lineFrame = useLinePlayer(
		current?.line && lineKey
			? {
					key: lineKey,
					line: current.line.line,
					onAnswer: session.onLineAnswer,
					onDone: session.onLineDone,
					label:
						current.line.count > 1
							? `Opening line ${current.line.index + 1} of ${current.line.count}`
							: undefined,
				}
			: null,
	);

	// The Backfill bar and the first-run note change only between Drills
	// (`session.changes-between-drills`), so the board does not move.
	const firstRun = view?.firstRun ?? false;
	const showBackfill =
		backfill.data !== undefined &&
		(firstRun || backfill.data.state === "running");
	const banner = useHeld(key, { firstRun, showBackfill }, () => true);

	if (session.training.isError)
		return (
			<div className="flex h-full min-h-0 flex-col px-4 pt-3">
				<p role="alert">Could not load today's Session.</p>
			</div>
		);

	const { answered, total } = plan
		? progressOf(plan.items)
		: { answered: 0, total: 0 };
	const frame: FrameView =
		lineFrame ?? drillFrame ?? placeholderFrame(session, { answered, total });

	return (
		<div
			className="flex h-full min-h-0 flex-col gap-2 px-4 pt-1 pb-2"
			data-testid="session-page"
		>
			{banner.showBackfill && backfill.data ? (
				<div className="shrink-0">
					<BackfillPanel view={backfill.data} />
				</div>
			) : banner.firstRun && !online ? (
				<div className="shrink-0">
					<NeedsConnectionNote what="import progress" />
				</div>
			) : null}
			{banner.firstRun ? (
				<p
					className="shrink-0 text-sm text-ink-soft"
					data-testid="session-first-run"
				>
					While your Games are analysed, train on puzzles near your rating. Your
					own Mistakes join as soon as a Game is Analysed.
				</p>
			) : null}
			<section
				className="flex min-h-0 flex-1 flex-col"
				data-testid={current ? "session-current" : "session-frame"}
				data-drill-id={current?.key.drillId}
				data-reason={current?.key.reason}
				data-kind={current?.line ? "opening-line" : undefined}
				data-line-index={current?.line?.index}
			>
				{plan ? (
					<SessionHeader
						plan={plan}
						current={current?.key ?? null}
						note={
							session.saveFailed ? (
								<span
									role="alert"
									className="text-loss"
									title="An Answer could not be saved on this device."
								>
									Not saved
								</span>
							) : current && session.saved ? (
								<span
									className="text-ink-soft"
									data-testid="answer-saved"
									title="Saved on this device"
								>
									Saved
								</span>
							) : null
						}
					/>
				) : (
					<div className="flex h-12 shrink-0 items-center">
						<PanelSkeleton lines={1} />
					</div>
				)}
				<DrillFrame view={frame} />
			</section>
		</div>
	);
}

/**
 * The frame when no Drill or line is on the board: placeholders while data
 * loads (`layout.placeholders`), the board that would not load, the start
 * screen and the done screen.
 */
function placeholderFrame(
	s: ReturnType<typeof useTrainingSession>,
	counts: { answered: number; total: number },
): FrameView {
	const { plan, view } = s;
	const { answered, total } = counts;
	const done = plan?.done ?? false;
	const loading = plan === null || !view;
	const minutes = estimateMinutes(plan?.estimatedSeconds ?? 0);
	const base: FrameView = {
		key: "session",
		testId: "drill-player",
		board: null,
		prompt: null,
	};
	if (loading || !plan) return { ...base, row: <ControlsSkeleton /> };
	const c = s.current;
	if (c) {
		if (c.boardFailed)
			return {
				...base,
				status: (
					<span role="alert" className="text-loss" data-testid="board-failed">
						Could not load this Drill's board.
					</span>
				),
				row: (
					<>
						<Button
							variant="outline"
							className={ROW_BUTTON}
							data-testid="board-retry"
							onClick={() => s.retryBoards()}
						>
							Retry
						</Button>
						<Button
							variant="outline"
							className={ROW_BUTTON}
							data-testid="board-skip"
							onClick={() => s.onSkip(c.key)}
						>
							Skip
						</Button>
					</>
				),
			};
		return { ...base, row: <ControlsSkeleton /> };
	}
	const still = {
		fen: START,
		orientation: "white" as const,
		lastMove: null,
		hint: null,
		hintSteps: 0 as const,
		canMove: false,
		animate: false,
		promotion: "choose" as const,
		onMove: () => false,
	};
	if (done)
		return {
			...base,
			board: still,
			prompt: (
				<span data-testid="session-done">
					{total === 0
						? "Nothing to train yet today."
						: "Today's Session is done."}
				</span>
			),
			status:
				total > 0 ? (
					<span className="text-ink-soft">
						{answered} {answered === 1 ? "Drill" : "Drills"} answered. Come back
						tomorrow, or train more for your Focus now.
					</span>
				) : null,
			row: (
				<Button
					variant="outline"
					className={cn(ROW_BUTTON, "w-full")}
					data-testid="session-more"
					onClick={s.askForMore}
				>
					More for your Focus
				</Button>
			),
		};
	if (s.playing) return { ...base, row: <ControlsSkeleton /> };
	return {
		...base,
		board: still,
		prompt: answered > 0 ? "Pick up where you left off" : "Ready to train",
		status: (
			<span className="text-ink-soft">
				{total} {total === 1 ? "Drill" : "Drills"}, about {minutes}{" "}
				{minutes === 1 ? "minute" : "minutes"}
				{answered > 0 ? `, ${answered} answered` : ""}.
			</span>
		),
		row: (
			<Button
				className={cn(ROW_BUTTON, "w-full")}
				data-testid="session-start"
				onClick={s.start}
			>
				{answered > 0 ? "Continue today's Session" : "Start today's Session"}
			</Button>
		),
	};
}
