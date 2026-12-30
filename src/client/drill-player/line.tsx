/**
 * Plays one Opening Drill line from move 1 (plan 003, "Opening Drills"):
 * the app plays the opponent's moves from the line after OPPONENT_MOVE_MS
 * (`opening-drill.line-play`, US2.2), and each Try at a Player move is
 * judged by `judgeLineMove` (`opening-drill.solve`). A wrong Try is taken
 * back with "Not your repertoire move. Try again." and the Repertoire move
 * stays hidden; the on-device engine then says whether the Try was a good
 * move all the same (`opening-drill.wrong-try`). Hint, Reset and Show
 * answer work as in 002 (`opening-drill.hint`, `opening-drill.reset`,
 * `opening-drill.show-answer`). Each Player move gives one Answer to its
 * own Opening Drill, saved as soon as its grade is final, and a move played
 * again after Reset adds none (`opening-drill.grades`,
 * `opening-drill.answers-every-move`). When the line ends, the board stays
 * at its last position and the Review of 002 opens over the line's moves,
 * with no continuation (`opening-drill.review`).
 *
 * Like the Drill player, a `LineRun` per line renders into the Session's one
 * frame (002 `layout.no-shift`).
 */
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { openingDrillId } from "#/domain/drill-id";
import { judgeLineMove } from "#/domain/opening-lines";
import {
	type Line,
	type LineStep,
	OPPONENT_MOVE_MS,
} from "#/domain/repertoire-types";
import { attemptFields, gradeDrill, hintMove } from "#/domain/solve";
import {
	type AnswerPayload,
	type Attempt,
	type DrillId,
	type HintStep,
	SOLVE_POINTS,
} from "#/domain/training-types";
import { cn } from "#/lib/utils";
import { useEngine } from "../engine/context";
import type { Engine } from "../engine/engine";
import { DrillFrame, type FrameView } from "./drill-frame";
import { moveGap } from "./line-engine";
import { play } from "./moves";
import { ReviewControls, type ReviewLine, useReview } from "./review";
import { FIRST_TRY_WRONG, TryControls } from "./try-controls";
import { IDLE_LINE } from "./use-drill-player";

export const START_FEN =
	"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/** Win chances are floats; a gap this close to the line counts as on it. */
const FLOAT_SLACK = 1e-9;

const WRONG_TRY = "Not your repertoire move. Try again.";

/** One Player move over the whole line play, Resets included. */
interface StepState {
	/** The most Hint steps used at this move. */
	hints: HintStep;
	/** The first Try was not the Repertoire move. */
	wrongTry: boolean;
	shown: boolean;
	/** Every Try until the Answer was saved. */
	tried: string[];
	turnAt: number;
	firstTryAt: number | null;
	/** Set once the Answer is saved; it says whether the move was Solved. */
	answered: { solved: boolean } | null;
}

export interface LineSnapshot {
	at: number;
	fen: string;
	lastMove: string | null;
	animate: boolean;
	/** The wrong Try just taken back; `good` once the engine found it within 5 points. */
	wrong: { id: number; good: boolean } | null;
	shownHint: HintStep;
	last: { step: number; solved: boolean; wrongTry: boolean } | null;
	done: boolean;
	solvedCount: number;
	review: ReviewLine | null;
}

function stepDrillId(line: Line, step: LineStep): DrillId {
	return (
		step.drillId ?? openingDrillId(line.colour, step.positionKey, step.uci)
	);
}

export interface LineRunInput {
	line: Line;
	engine: () => Engine;
	onAnswer: (answer: AnswerPayload) => void;
}

export class LineRun {
	readonly line: Line;
	private readonly input: LineRunInput;
	private readonly listeners = new Set<() => void>();
	private states = new Map<number, StepState>();
	private at = 0;
	private fen = START_FEN;
	private lastMove: string | null = null;
	private animate = false;
	private wrong: { id: number; good: boolean } | null = null;
	private shownHint: HintStep = 0;
	private last: LineSnapshot["last"] = null;
	private wrongTries = 0;
	private alive = false;
	private timer: ReturnType<typeof setTimeout> | null = null;
	private snap: LineSnapshot;

	constructor(input: LineRunInput) {
		this.input = input;
		this.line = input.line;
		this.snap = this.build();
	}

	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	getSnapshot = () => this.snap;

	start() {
		if (this.alive) return;
		this.alive = true;
		this.emit();
	}

	dispose() {
		this.alive = false;
		if (this.timer !== null) clearTimeout(this.timer);
		this.timer = null;
	}

	private get step(): LineStep | undefined {
		return this.line.steps[this.at];
	}

	private get canMove(): boolean {
		return this.step?.by === "player";
	}

	/** A Player move's time runs from the first time it waits for the Player. */
	private stateOf(at: number): StepState {
		let s = this.states.get(at);
		if (!s) {
			s = {
				hints: 0,
				wrongTry: false,
				shown: false,
				tried: [],
				turnAt: Date.now(),
				firstTryAt: null,
				answered: null,
			};
			this.states.set(at, s);
		}
		return s;
	}

	/** Save the move's Answer once its grade is final; a saved one is never written again. */
	private answer(i: number, s: StepState) {
		const lineStep = this.line.steps[i];
		if (s.answered !== null || lineStep === undefined) return;
		const attempt: Attempt = {
			wrongTry: s.wrongTry,
			shown: s.shown,
			timedOut: false,
			hints: s.hints,
			best: true,
		};
		const { solved, grade } = gradeDrill(attempt);
		s.answered = { solved };
		this.input.onAnswer({
			drillId: stepDrillId(this.line, lineStep),
			moves: [...s.tried],
			ms: (s.firstTryAt ?? Date.now()) - s.turnAt,
			solved,
			grade,
			rule: "none",
			...attemptFields(attempt),
		});
	}

	private advance(uci: string, next: string) {
		this.fen = next;
		this.lastMove = uci;
		this.animate = true;
		this.wrong = null;
		this.shownHint = 0;
		this.at += 1;
		this.emit();
	}

	/** The move is played on the board: the line goes on. */
	private finish(i: number, s: StepState, uci: string, next: string) {
		this.answer(i, s);
		this.last = {
			step: i,
			solved: s.answered?.solved ?? false,
			wrongTry: s.wrongTry,
		};
		this.advance(uci, next);
	}

	/** The opponent's move from the line, at once (US2.2), also after Reset. */
	private scheduleOpponent() {
		const step = this.step;
		if (!this.alive || step?.by !== "opponent" || this.timer !== null) return;
		const at = this.at;
		this.timer = setTimeout(() => {
			this.timer = null;
			if (!this.alive || this.at !== at) return;
			const next = play(this.fen, step.uci);
			if (next === null)
				throw new Error(`${step.uci} is not legal in ${this.fen}`);
			this.advance(step.uci, next);
		}, OPPONENT_MOVE_MS);
	}

	move = (uci: string): boolean => {
		const step = this.step;
		if (!this.canMove || step === undefined) return false;
		const next = play(this.fen, uci);
		if (next === null) return false;
		const at = this.at;
		const state = this.stateOf(at);
		if (state.answered === null) {
			state.firstTryAt ??= Date.now();
			state.tried.push(uci);
		}
		const judged = judgeLineMove(this.line, at, uci);
		if (judged.right) {
			this.finish(at, state, uci, next);
			return true;
		}
		// A wrong Try: taken back at once, the Repertoire move stays hidden.
		if (state.answered === null && state.tried.length === 1)
			state.wrongTry = true;
		this.answer(at, state);
		const id = ++this.wrongTries;
		this.wrong = { id, good: false };
		this.emit();
		const fen = this.fen;
		Promise.resolve()
			.then(() => moveGap(this.input.engine(), fen, judged.expected, uci))
			.then(
				(gap) => {
					if (
						this.alive &&
						this.wrong?.id === id &&
						gap <= SOLVE_POINTS + FLOAT_SLACK
					) {
						this.wrong = { id, good: true };
						this.emit();
					}
				},
				(error: unknown) => {
					// The note is a courtesy; the Try is judged without it.
					if (this.alive)
						console.error("line player: the device engine failed", error);
				},
			);
		return false;
	};

	hint = () => {
		const step = this.step;
		if (!this.canMove || step === undefined || this.shownHint >= 2) return;
		const state = this.stateOf(this.at);
		const steps = (this.shownHint + 1) as HintStep;
		this.shownHint = steps;
		// A Hint after the Answer was saved shows, but changes nothing.
		if (state.answered === null && steps > state.hints) state.hints = steps;
		this.emit();
	};

	showAnswer = () => {
		const step = this.step;
		if (!this.canMove || step === undefined) return;
		const state = this.stateOf(this.at);
		const next = play(this.fen, step.uci);
		if (next === null)
			throw new Error(`${step.uci} is not legal in ${this.fen}`);
		state.shown ||= state.answered === null;
		this.finish(this.at, state, step.uci, next);
	};

	reset = () => {
		if (this.at === 0 || this.at >= this.line.steps.length) return;
		if (this.timer !== null) clearTimeout(this.timer);
		this.timer = null;
		this.fen = START_FEN;
		this.lastMove = null;
		this.animate = false;
		this.wrong = null;
		this.shownHint = 0;
		this.last = null;
		this.at = 0;
		this.emit();
	};

	private emit() {
		this.snap = this.build();
		this.scheduleOpponent();
		for (const listener of this.listeners) listener();
	}

	private build(): LineSnapshot {
		const done = this.at >= this.line.steps.length;
		if (this.canMove) this.stateOf(this.at);
		return {
			at: this.at,
			fen: this.fen,
			lastMove: this.lastMove,
			animate: this.animate,
			wrong: this.wrong,
			shownHint: this.shownHint,
			last: this.last,
			done,
			solvedCount: [...this.states.values()].filter((s) => s.answered?.solved)
				.length,
			review: done
				? {
						start: START_FEN,
						moves: this.line.steps.map((s) => s.uci),
						drillLength: this.line.steps.length,
						continuation: null,
					}
				: null,
		};
	}
}

export interface LinePlayerInput {
	/** The line on the board; a new key is a new line play. */
	key: string;
	line: Line;
	/** Called once per Player move of the line play, when its grade is final. */
	onAnswer: (answer: AnswerPayload) => void;
	/** The Player moves on from the line's Review. */
	onDone: () => void;
	/** "Opening line 2 of 3", when the Session plays more than one. */
	label?: string;
}

const NO_RUN = { subscribe: () => () => {}, getSnapshot: () => null };

export function useLinePlayer(input: LinePlayerInput | null): FrameView | null {
	const getEngine = useEngine();
	const latest = useRef(input);
	latest.current = input;
	const key = input?.key ?? null;
	// biome-ignore lint/correctness/useExhaustiveDependencies: one run per key
	const run = useMemo(() => {
		const now = latest.current;
		if (!now) return null;
		return new LineRun({
			line: now.line,
			engine: getEngine,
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
	const review = useReview(snap?.review ?? IDLE_LINE);
	if (!run || !snap || !key || !input) return null;
	const { line } = run;
	const colour = line.colour;
	const side = colour === "white" ? "White" : "Black";
	const step = line.steps[snap.at];
	const canMove = step?.by === "player";
	const playerSteps = line.steps.filter((s) => s.by === "player").length;
	const hint =
		canMove && step && snap.shownHint > 0
			? hintMove({ kind: "line", uci: step.uci }, 0)
			: null;
	const lastVerdict =
		snap.last && !snap.wrong ? (
			<span
				className={cn(
					"font-semibold",
					snap.last.solved ? "text-gain" : "text-loss",
				)}
				data-testid="line-verdict"
				data-solved={String(snap.last.solved)}
				data-step={snap.last.step}
			>
				{snap.last.solved ? "Solved" : "Not solved"}
			</span>
		) : null;
	const frame: FrameView = {
		key,
		testId: "line-player",
		data: { line: line.steps.map((s) => s.uci).join(" ") },
		boardData: { step: String(snap.at) },
		board: snap.review
			? {
					fen: review.fen,
					orientation: colour,
					lastMove: review.lastMove,
					hint: null,
					hintSteps: 0,
					canMove: false,
					animate: review.animate,
					promotion: "queen",
					onMove: () => false,
				}
			: {
					fen: snap.fen,
					orientation: colour,
					lastMove: snap.lastMove,
					hint,
					hintSteps: snap.shownHint,
					canMove,
					animate: snap.animate,
					// Openings to move 12 hardly promote; a promotion takes a queen.
					promotion: "queen",
					onMove: run.move,
				},
		prompt: (
			<span data-testid="line-prompt">
				{snap.done
					? "Line done"
					: canMove
						? `Your Repertoire move as ${side}`
						: "Opponent to move"}
			</span>
		),
		aside: (
			<span className="num text-sm text-ink-soft">
				{input.label ? `${input.label}, ` : ""}Move{" "}
				{Math.min(snap.at, line.steps.length - 1) + 1} of {line.steps.length}
			</span>
		),
		track: lastVerdict,
	};
	if (snap.review) {
		frame.status = (
			<span className="flex flex-col">
				<span data-testid="line-done">
					{snap.solvedCount} of {playerSteps}{" "}
					{playerSteps === 1 ? "move" : "moves"} Solved in this line.
				</span>
				{snap.last?.wrongTry ? (
					<span className="text-ink-soft" data-testid="line-verdict-reason">
						{FIRST_TRY_WRONG}
					</span>
				) : null}
			</span>
		);
		frame.review = (
			<ReviewControls
				line={snap.review}
				review={review}
				onNext={() => latest.current?.onDone()}
			/>
		);
		return frame;
	}
	frame.status = snap.wrong ? (
		<span className="flex flex-col">
			<output
				className="font-semibold text-loss"
				data-testid="drill-try-message"
			>
				{WRONG_TRY}
			</output>
			{snap.wrong.good ? (
				<span data-testid="line-good-move">
					A good move, but not your repertoire move.
				</span>
			) : null}
		</span>
	) : snap.last?.wrongTry ? (
		<span className="text-ink-soft" data-testid="line-verdict-reason">
			{FIRST_TRY_WRONG}
		</span>
	) : null;
	frame.row = (
		<TryControls
			hints={snap.shownHint}
			canHint={canMove}
			canReset={snap.at > 0}
			canShow={canMove}
			onHint={run.hint}
			onReset={run.reset}
			onShowAnswer={run.showAnswer}
		/>
	);
	return frame;
}

export interface LinePlayerProps {
	line: Line;
	onAnswer: (answer: AnswerPayload) => void;
	onDone: () => void;
}

/** One line in its own frame. */
export function LinePlayer({ line, onAnswer, onDone }: LinePlayerProps) {
	const view = useLinePlayer({
		key: line.steps.map((s) => s.uci).join(" "),
		line,
		onAnswer,
		onDone,
	});
	if (!view) return null;
	return (
		<div className="flex h-[48rem] flex-col">
			<DrillFrame view={view} />
		</div>
	);
}
