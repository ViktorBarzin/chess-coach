/**
 * The Drill player as a hook (spec 002 `layout.no-shift`): one `DrillRun`
 * per Drill, keyed by the Session item, rendered into the one `DrillFrame`
 * the Session page keeps mounted. A new key starts a new run; the old one is
 * disposed, which saves a play-out left half way as Not solved.
 */
import {
	type ReactNode,
	useEffect,
	useMemo,
	useRef,
	useSyncExternalStore,
} from "react";
import { uciToSan } from "#/components/format";
import { Button } from "#/components/ui/button";
import {
	type AnswerPayload,
	COMBO_HARD_REASON,
	type Grade,
	PLAYOUT_MAX_MOVES,
} from "#/domain/training-types";
import type { Candidate, Colour } from "#/domain/types";
import { cn } from "#/lib/utils";
import { useEngine } from "../engine/context";
import type { FrameView } from "./drill-frame";
import {
	type DrillEnd,
	DrillRun,
	type DrillSnapshot,
	type PlayableDrill,
	THINKING_MESSAGE,
} from "./drill-run";
import { ReviewControls, type ReviewLine, useReview } from "./review";
import { FIRST_TRY_WRONG, ROW_BUTTON, TryControls } from "./try-controls";

export interface DrillPlayerInput {
	/** The Session item; a new key is a new showing. */
	key: string;
	drill: PlayableDrill;
	/** The Focus this week; the rule is fixed when the Drill is shown. */
	focus: Candidate | null;
	winningLine: number;
	/** Called once per showing, with the Answer, as soon as its grade is final. */
	onAnswer: (answer: AnswerPayload) => void;
	/** The Player moves on from the Review. */
	onNext: () => void;
}

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
/** What `useReview` holds while no Review is open. */
export const IDLE_LINE: ReviewLine = {
	start: START,
	moves: [],
	drillLength: 0,
	continuation: null,
};

const GRADE_LABEL: Record<Grade, string> = {
	good: "Good",
	hard: "Hard",
	again: "Again",
};

const NO_RUN = { subscribe: () => () => {}, getSnapshot: () => null };

export function useDrillPlayer(
	input: DrillPlayerInput | null,
): FrameView | null {
	const getEngine = useEngine();
	const latest = useRef(input);
	latest.current = input;
	const key = input?.key ?? null;
	// The run is made once per key: a refetched Drill object or a changed
	// Focus does not change the Drill on the board (`session.changes-between-drills`).
	// biome-ignore lint/correctness/useExhaustiveDependencies: one run per key
	const run = useMemo(() => {
		const now = latest.current;
		if (!now) return null;
		return new DrillRun({
			drill: now.drill,
			focus: now.focus,
			winningLine: now.winningLine,
			engine: getEngine,
			// The Answer goes to the item the run was made for, also when the
			// run is disposed after the page moved on (a play-out left half way).
			onAnswer: (answer) => now.onAnswer(answer),
		});
	}, [key]);
	useEffect(() => {
		run?.start();
		return () => run?.dispose();
	}, [run]);
	const store = run ?? NO_RUN;
	const snap = useSyncExternalStore(
		store.subscribe,
		store.getSnapshot,
		store.getSnapshot,
	);
	const line = snap?.end?.line ?? IDLE_LINE;
	const review = useReview(line);
	if (!run || !snap || !key) return null;
	return frameOf(run, snap, key, review, () => latest.current?.onNext());
}

function frameOf(
	run: DrillRun,
	snap: DrillSnapshot,
	key: string,
	review: ReturnType<typeof useReview>,
	onNext: () => void,
): FrameView {
	const { drill, colour } = run;
	const side = sideName(colour);
	const end = snap.end;
	const stage = snap.stage;
	const frame: FrameView = {
		key,
		testId: "drill-player",
		data: { kind: drill.kind, stage: stage.name },
		boardData: { step: String(snap.step) },
		board: end
			? {
					fen: review.fen,
					orientation: colour,
					lastMove: review.lastMove,
					hint: null,
					hintSteps: 0,
					canMove: false,
					animate: review.animate,
					promotion: "choose",
					onMove: () => false,
				}
			: {
					fen: snap.fen,
					orientation: colour,
					lastMove: snap.lastMove,
					hint: snap.hint,
					hintSteps: snap.marks,
					canMove: snap.canMove,
					animate: snap.animate,
					promotion: "choose",
					onMove: run.move,
				},
		prompt: null,
	};
	if (end) {
		frame.prompt = (
			<span
				className={end.answer.solved ? "text-gain" : "text-loss"}
				data-testid="drill-verdict"
				data-solved={String(end.answer.solved)}
			>
				{end.answer.solved ? "Solved" : "Not solved"}
			</span>
		);
		frame.aside = <GradeBadge grade={end.answer.grade} />;
		frame.track =
			drill.kind === "mistake" ? <GameMove mistake={drill.mistake} /> : null;
		frame.status = <EndReasons end={end} lineStart={run.lineStart} />;
		frame.review = (
			<ReviewControls line={end.line} review={review} onNext={onNext} />
		);
		return frame;
	}
	frame.prompt = (
		<span data-testid="drill-prompt">
			{stage.name === "playout"
				? stage.turn === "engine"
					? `The engine is replying as ${sideName(otherSide(colour))}`
					: `Your move as ${side}: reach 90% within 15 moves`
				: drill.kind === "mistake" && snap.step > 0
					? `Find ${side}'s next move`
					: `Find the best move for ${side}`}
		</span>
	);
	frame.aside = <Timers snap={snap} />;
	frame.track =
		snap.playout !== null ? (
			<span
				className="num"
				data-testid="drill-playout"
				data-moves={snap.playout.moves.join(" ")}
				data-turn={stage.name === "playout" ? stage.turn : ""}
			>
				Play-out: {snap.playout.moves.length} of {PLAYOUT_MAX_MOVES} moves, win
				chance {Math.round(snap.playout.win)}%
			</span>
		) : snap.movesToFind !== null ? (
			<MoveCount at={snap.step + 1} of={snap.movesToFind} />
		) : null;
	frame.status = <PlayStatus snap={snap} colour={colour} />;
	frame.extra = <MovesSoFar start={run.lineStart} moves={snap.moves} />;
	frame.row =
		stage.name === "playout" ? (
			<Button
				variant="outline"
				className={cn(ROW_BUTTON, "w-full")}
				data-testid="drill-playout-stop"
				onClick={run.stopPlayout}
			>
				Stop the play-out
			</Button>
		) : (
			<TryControls
				hints={snap.marks}
				canHint={snap.canHint}
				canReset={snap.canReset}
				canShow={snap.canShow}
				onHint={run.hint}
				onReset={run.reset}
				onShowAnswer={run.showAnswer}
			/>
		);
	return frame;
}

/**
 * The moves on the board so far, as the Review will list them (mock A).
 * Full width and from the left, so a new move never moves the ones before
 * it (002 layout.no-shift).
 */
function MovesSoFar({ start, moves }: { start: string; moves: string[] }) {
	if (moves.length === 0) return null;
	return (
		<ol
			className="flex max-h-20 w-full flex-wrap content-end justify-start gap-x-2 overflow-hidden text-base text-ink-soft"
			data-testid="drill-moves"
		>
			{uciToSan(start, moves).map((san, i) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: one chip per half-move, in order
				<li key={i}>{san}</li>
			))}
		</ol>
	);
}

function sideName(colour: Colour): string {
	return colour === "white" ? "White" : "Black";
}

function otherSide(colour: Colour): Colour {
	return colour === "white" ? "black" : "white";
}

/** "Move 2 of 3" with one mark per move (mock A). */
export function MoveCount({ at, of }: { at: number; of: number }) {
	return (
		<span
			className="num flex items-center gap-2 font-semibold text-ink"
			data-testid="drill-move-count"
			data-at={at}
			data-of={of}
		>
			Move {Math.min(at, of)} of {of}
			<span className="flex gap-1" aria-hidden="true">
				{Array.from({ length: of }, (_, i) => (
					<i
						// biome-ignore lint/suspicious/noArrayIndexKey: one mark per move, fixed order
						key={i}
						className={cn(
							"block h-1.5 w-5 rounded-sm",
							i + 1 < at
								? "bg-board-dark"
								: i + 1 === at
									? "border-2 border-board-dark"
									: "bg-rule",
						)}
					/>
				))}
			</span>
		</span>
	);
}

function Timers({ snap }: { snap: DrillSnapshot }) {
	return (
		<>
			{snap.waitLeft > 0 ? (
				<span
					className="num rounded-full border px-3 py-1 text-lg"
					data-testid="drill-countdown"
					aria-live="polite"
				>
					{Math.ceil(snap.waitLeft / 1000)}
				</span>
			) : null}
			{snap.clockLeft !== null ? (
				<span
					className="num rounded-md border px-3 py-1 text-lg"
					data-testid="drill-clock"
				>
					0:
					{String(Math.max(0, Math.ceil(snap.clockLeft / 1000))).padStart(
						2,
						"0",
					)}
				</span>
			) : null}
		</>
	);
}

export function GradeBadge({ grade }: { grade: Grade }) {
	return (
		<span
			className={cn(
				"rounded-md px-2.5 py-1 text-sm font-bold",
				grade === "again" ? "bg-loss/10 text-loss" : "bg-gain/10 text-gain",
			)}
			data-testid="drill-grade"
			data-grade={grade}
		>
			{GRADE_LABEL[grade]}
		</span>
	);
}

function PlayStatus({
	snap,
	colour,
}: {
	snap: DrillSnapshot;
	colour: Colour;
}): ReactNode {
	const status = snap.status;
	if (status === null) return null;
	switch (status.kind) {
		case "wrong":
			return (
				<output
					className="font-semibold text-loss"
					data-testid="drill-try-message"
				>
					{status.text}
				</output>
			);
		case "thinking":
			return (
				<output className="text-ink-soft" data-testid="drill-thinking">
					{THINKING_MESSAGE}
				</output>
			);
		case "hint":
			return (
				<span className="text-ink-soft">
					Tap Hint again for the target square.
				</span>
			);
		case "good":
			return (
				<span
					className="font-semibold text-gain"
					data-testid="drill-combo-good"
				>
					{status.move} works. {sideName(otherSide(colour))} replied{" "}
					{status.reply}.
				</span>
			);
	}
}

function EndReasons({ end, lineStart }: { end: DrillEnd; lineStart: string }) {
	const { answer } = end;
	const comboHard =
		answer.combo !== undefined &&
		answer.combo.slip !== null &&
		answer.grade === "hard";
	return (
		<span className="flex flex-col text-ink-soft">
			{answer.timedOut ? <span>The clock ran out.</span> : null}
			{answer.wrongTry ? (
				<span data-testid="drill-verdict-reason">{FIRST_TRY_WRONG}</span>
			) : comboHard ? (
				<span data-testid="drill-verdict-reason">{COMBO_HARD_REASON}</span>
			) : null}
			{end.bestNamed ? (
				<span data-testid="drill-best-named" data-uci={end.bestNamed}>
					The engine's best move was{" "}
					<b className="text-ink">
						{uciToSan(lineStart, [end.bestNamed])[0] ?? end.bestNamed}
					</b>
					.
				</span>
			) : null}
			{end.engineFailed === "before" ? (
				<span role="alert" data-testid="drill-playout-failed">
					The engine did not start on this device, so the play-out did not run.
				</span>
			) : end.engineFailed === "during" ? (
				<span role="alert" data-testid="drill-playout-failed">
					The engine on this device stopped during the play-out, so the play-out
					counts as Not solved.
				</span>
			) : end.engineFailed === "combo" ? (
				<span role="alert" data-testid="drill-combo-ended">
					The engine on this device stopped, so the Combination ended at your
					last move.
				</span>
			) : null}
		</span>
	);
}

/** `drill.game-context`: the move from the Game and its chess.com link. */
function GameMove({
	mistake,
}: {
	mistake: Extract<PlayableDrill, { kind: "mistake" }>["mistake"];
}) {
	return (
		<span className="flex min-w-0 items-center gap-3">
			<span
				className="truncate"
				data-testid="drill-game-move"
				data-uci={mistake.played}
			>
				In the Game you played{" "}
				<b className="text-ink">
					{uciToSan(mistake.fen, [mistake.played])[0] ?? mistake.played}
				</b>
			</span>
			<a
				className="shrink-0 underline underline-offset-4"
				data-testid="drill-game-link"
				href={mistake.url}
				target="_blank"
				rel="noreferrer"
			>
				chess.com
			</a>
		</span>
	);
}
