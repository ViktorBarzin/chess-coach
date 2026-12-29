import { DrillPlayer } from "#/client/drill-player";
import { LinePlayer } from "#/client/drill-player/line";
import { BackfillPanel } from "#/components/backfill-panel";
import { NeedsConnectionNote, useOnline } from "#/components/connection";
import { Button } from "#/components/ui/button";
import { useBackfill } from "#/components/use-coach";
import { SessionHeader } from "./session-header";
import { SessionList } from "./session-list";
import { progressOf } from "./session-state";
import { useTrainingSession } from "./use-training-session";

/**
 * Today's Session: the header, then the Drill on the board, the start
 * screen, or the done screen with more for the Focus (`session.*`). Before
 * the first Game is Analysed the Backfill bar sits above a Session of
 * Puzzle Drills (`firstrun.puzzle-session`).
 */
export function SessionView() {
	const session = useTrainingSession();
	const backfill = useBackfill(true);
	const online = useOnline();
	const { view, plan, current } = session;
	if (session.training.isError)
		return <p role="alert">Could not load today's Session.</p>;
	if (!view || !plan) return <p className="text-ink-soft">Loading...</p>;
	const showBackfill =
		backfill.data !== undefined &&
		(view.firstRun || backfill.data.state === "running");
	const { answered, total } = progressOf(plan.items);
	return (
		<>
			{showBackfill && backfill.data ? (
				<BackfillPanel view={backfill.data} />
			) : view.firstRun && !online ? (
				<NeedsConnectionNote what="import progress" />
			) : null}
			{view.firstRun ? (
				<p className="text-ink-soft" data-testid="session-first-run">
					While your Games are analysed, train on puzzles near your rating. Your
					own Mistakes join as soon as a Game is Analysed.
				</p>
			) : null}
			<SessionHeader plan={plan} />
			{session.saveFailed ? (
				<p role="alert" className="text-sm text-loss">
					An Answer could not be saved on this device.
				</p>
			) : null}
			{current ? (
				<section
					className="flex flex-col gap-3"
					data-testid="session-current"
					data-drill-id={current.key.drillId}
					data-reason={current.key.reason}
					data-kind={current.line ? "opening-line" : undefined}
					data-line-index={current.line?.index}
				>
					{current.line ? (
						<>
							{current.line.count > 1 ? (
								<p className="num text-sm text-ink-soft">
									Opening line {current.line.index + 1} of {current.line.count}
								</p>
							) : null}
							<LinePlayer
								key={`${current.line.run}/${current.line.index}`}
								line={current.line.line}
								onAnswer={session.onLineAnswer}
								onDone={session.onLineDone}
							/>
						</>
					) : current.drill ? (
						<DrillPlayer
							key={`${current.key.drillId}/${current.key.reason}`}
							drill={current.drill}
							focus={view.focus}
							winningLine={view.winningLine}
							onAnswer={(answer) => session.onAnswer(current.key, answer)}
							onNext={session.onNext}
						/>
					) : current.boardFailed ? (
						<div className="flex flex-col gap-2" data-testid="board-failed">
							<p role="alert" className="text-sm text-loss">
								Could not load this Drill's board.
							</p>
							<div className="flex gap-2">
								<Button
									variant="outline"
									data-testid="board-retry"
									onClick={() => session.retryBoards()}
								>
									Retry
								</Button>
								<Button
									variant="outline"
									data-testid="board-skip"
									onClick={() => session.onSkip(current.key)}
								>
									Skip
								</Button>
							</div>
						</div>
					) : (
						<p className="text-ink-soft">Loading the board...</p>
					)}
					{session.saved ? (
						<p className="text-sm text-ink-soft" data-testid="answer-saved">
							Saved on this device
						</p>
					) : null}
				</section>
			) : plan.done ? (
				<section className="flex flex-col gap-3" data-testid="session-done">
					<p className="font-book text-xl">
						{total === 0
							? "Nothing to train yet today."
							: "Today's Session is done."}
					</p>
					{total > 0 ? (
						<p className="text-ink-soft">
							{answered} {answered === 1 ? "Drill" : "Drills"} answered. Come
							back tomorrow, or train more for your Focus now.
						</p>
					) : null}
					<Button
						variant="outline"
						className="self-start"
						data-testid="session-more"
						onClick={session.askForMore}
					>
						More for your Focus
					</Button>
				</section>
			) : session.playing ? (
				<p className="text-ink-soft">Loading...</p>
			) : (
				<Button
					size="lg"
					className="self-start"
					data-testid="session-start"
					onClick={session.start}
				>
					{answered > 0 ? "Continue today's Session" : "Start today's Session"}
				</Button>
			)}
			<SessionList items={plan.items} current={current?.key ?? null} />
		</>
	);
}
