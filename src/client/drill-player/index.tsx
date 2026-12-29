/**
 * Plays one Mistake or Puzzle Drill on the device: the board, the Tries,
 * Hint, Reset and Show answer, the Focus rule, the verdict and the line
 * replay (plan 002, "Solve" and "Focus play rules"). No network call sits
 * between a move and its verdict (`outcome.instant-verdict`): Mistake Drills
 * are judged on the stored win chances, Puzzle Drills on the solution,
 * play-outs by the device engine.
 *
 * One Answer per showing (`answer.one-per-showing`), saved as soon as its
 * grade is final (`answer.when-final`): at the first wrong Try, at Show
 * answer, at clock zero, or when the Drill is found (after the play-out for
 * Missed Wins). The Drill stays on the board until the Player ends it and
 * taps Next; Tries after the save write nothing.
 */
import {
	type CSSProperties,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { Chessboard } from "react-chessboard";
import { uciToSan } from "#/components/format";
import { Button } from "#/components/ui/button";
import { focusRuleFor, playoutVerdict } from "#/domain/focus-rule";
import {
	attemptFields,
	bestMoveScore,
	gradeDrill,
	type HintSource,
	hintMove,
	judgeMistake,
	judgePuzzleStep,
} from "#/domain/solve";
import {
	type AnswerPayload,
	type Attempt,
	CLOCK_MS,
	type DrillId,
	type FocusRule,
	type HintStep,
	type PuzzleInfo,
	RUSHED_WAIT_MS,
} from "#/domain/training-types";
import type { Candidate, Colour } from "#/domain/types";
import { winChance } from "#/domain/win-chance";
import type { MistakeDrillView } from "#/lib/views";
import { useEngine } from "../engine/context";
import { JUDGE_NODES, REPLY_MOVETIME_MS } from "../engine/engine";
import {
	gameEnd,
	isPromotion,
	linePositions,
	otherColour,
	ownPiece,
	play,
	sideToMove,
	targets,
} from "./moves";
import { FIRST_TRY_WRONG, hintSquareStyles, TryControls } from "./try-controls";

/** A Drill the board can play. Opening Drills come with spec 003. */
export type PlayableDrill =
	| { kind: "mistake"; id: DrillId; mistake: MistakeDrillView }
	| { kind: "puzzle"; id: DrillId; puzzle: PuzzleInfo };

export interface DrillPlayerProps {
	drill: PlayableDrill;
	/** The Focus this week; the rule is `focusRuleFor(drill.kind, focus)`. */
	focus: Candidate | null;
	/** Win chance at or above which a Missed Wins play-out starts. */
	winningLine: number;
	/** Called once per showing, with the Answer, as soon as its grade is final. */
	onAnswer: (answer: AnswerPayload) => void;
	/** The Player moves on after the verdict and line replay. */
	onNext: () => void;
}

/** The puzzle's first move (the opponent's) is played after this. */
export const PUZZLE_INTRO_MS = 600;
/** The app plays a puzzle reply after this. */
export const PUZZLE_REPLY_MS = 400;
/** One move of the best line every this often. */
export const LINE_STEP_MS = 800;
/** A wrong Try stays on the board this long (about one frame), then is taken back. */
export const TAKE_BACK_MS = 16;
/** `solve.wrong-try` */
export const WRONG_TRY_MESSAGE = "Not the best move. Try again.";
const TICK_MS = 100;
/** The last move's squares: --brass at 40%, over the square's colour. */
const LAST_MOVE_TINT = "rgba(154, 115, 24, 0.4)";
const PROMOTIONS = ["q", "r", "b", "n"] as const;
const PROMOTION_LABEL = { q: "Queen", r: "Rook", b: "Bishop", n: "Knight" };

type Stage =
	| { name: "intro" }
	| { name: "play" }
	/**
	 * The app is replying, a wrong Try is being taken back (`takeBack`: the
	 * Time Trouble clock runs on), or the engine is judging.
	 */
	| { name: "busy"; takeBack?: true }
	| { name: "playout"; turn: "player" | "engine" }
	/**
	 * The Drill has ended; `answer` is the one saved for this showing.
	 * `engineFailed`: the device engine failed `before` the play-out started
	 * (graded on the first move) or `during` it (Not solved).
	 */
	| {
			name: "verdict";
			answer: AnswerPayload;
			engineFailed?: "before" | "during";
	  };

/** What async steps and the unmount cleanup read; render reads state. */
interface Run {
	/**
	 * The first Try at each move to find, in order, up to the save. Tries
	 * after a Reset replay moves already tried and are not added again.
	 */
	moves: string[];
	shownAt: number;
	/** When the Time Trouble clock of the move to find started. */
	turnAt: number;
	firstMoveAt: number | null;
	/** The furthest puzzle step reached; a Reset replays up to it without a new clock. */
	reached: number;
	/** The puzzle steps (or the Mistake's one move) that have had a Try. */
	tried: Set<number>;
	attempt: Attempt;
	playoutMoves: string[];
	winChances: number[];
	startWin: number;
	/** The Answer of this showing, once saved. */
	answer: AnswerPayload | null;
	alive: boolean;
}

export function DrillPlayer({
	drill,
	focus,
	winningLine,
	onAnswer,
	onNext,
}: DrillPlayerProps) {
	// Fixed for this Drill: a Focus that changes mid Drill (a refetch) must
	// not switch rules, nor end a play-out through the unmount cleanup below.
	const [rule] = useState<FocusRule>(() => focusRuleFor(drill.kind, focus));
	const getEngine = useEngine();
	const colour = playerColour(drill);
	const { lineStart, line, startFen, introMove } = useMemo(
		() => drillLine(drill),
		[drill],
	);

	const [fen, setFen] = useState(startFen);
	const [stage, setStage] = useState<Stage>(
		drill.kind === "puzzle" ? { name: "intro" } : { name: "play" },
	);
	/** The Player move to find: 0 for a Mistake, the puzzle's Player-move index. */
	const [step, setStep] = useState(0);
	const [now, setNow] = useState(() => Date.now());
	/** The Rushed Moves wait ends at this instant (`focus-rule.rushed-each-try`). */
	const [waitUntil, setWaitUntil] = useState(() => Date.now() + RUSHED_WAIT_MS);
	const [marks, setMarks] = useState<HintStep>(0);
	const [message, setMessage] = useState<string | null>(null);
	const [selected, setSelected] = useState<string | null>(null);
	const [promotion, setPromotion] = useState<{
		from: string;
		to: string;
	} | null>(null);
	const [lineStep, setLineStep] = useState(0);
	/** The move that made the board's position, marked on its squares. */
	const [lastMove, setLastMove] = useState<string | null>(null);
	const [playoutView, setPlayoutView] = useState<{
		moves: string[];
		win: number;
	} | null>(null);

	const run = useRef<Run>({
		moves: [],
		shownAt: Date.now(),
		turnAt: Date.now(),
		firstMoveAt: null,
		reached: 0,
		tried: new Set(),
		attempt: {
			wrongTry: false,
			shown: false,
			timedOut: false,
			hints: 0,
			best: true,
		},
		playoutMoves: [],
		winChances: [],
		startWin: 0,
		answer: null,
		alive: true,
	});
	const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
	const stageRef = useRef(stage);
	stageRef.current = stage;
	const onAnswerRef = useRef(onAnswer);
	onAnswerRef.current = onAnswer;

	function later(fn: () => void, ms: number) {
		const timer = setTimeout(() => {
			timers.current.delete(timer);
			if (run.current.alive) fn();
		}, ms);
		timers.current.add(timer);
	}

	function clearLater() {
		for (const timer of timers.current) clearTimeout(timer);
		timers.current.clear();
	}

	/** Saves this showing's Answer once (`answer.one-per-showing`); later calls write nothing. */
	function save(playout?: boolean): AnswerPayload {
		const r = run.current;
		if (r.answer) return r.answer;
		r.answer = buildAnswer(r, drill.id, rule, playout);
		onAnswerRef.current(r.answer);
		return r.answer;
	}

	function restartWait() {
		const at = Date.now();
		setNow(at);
		setWaitUntil(at + RUSHED_WAIT_MS);
	}

	/**
	 * The Drill ends (found, Show answer, clock zero, play-out over): the
	 * Answer is saved if it was not yet, and the board goes back to the
	 * start and plays the line (`solve.line-on-end`).
	 */
	function end(playout?: boolean, engineFailed?: "before" | "during") {
		if (stageRef.current.name === "verdict") return;
		clearLater();
		const answer = save(playout);
		setSelected(null);
		setPromotion(null);
		setMessage(null);
		setMarks(0);
		setLineStep(0);
		setFen(lineStart);
		const verdict: Stage = { name: "verdict", answer, engineFailed };
		stageRef.current = verdict;
		setStage(verdict);
	}

	function endPlayout(reached: boolean, engineFailed?: "during") {
		run.current.attempt.playout = reached ? "reached" : "failed";
		end(true, engineFailed);
	}

	/**
	 * The engine runs only after a Solving move. If it fails before the
	 * Player's first play-out move, the Drill is graded on that Solving move
	 * alone; once the Player has played on, the play-out is Not solved. Either
	 * way the Drill is answered, so it does not stay the Session's open item.
	 */
	function engineFailed(error: unknown) {
		if (!run.current.alive) return;
		console.error("drill player: the device engine failed", error);
		if (run.current.playoutMoves.length > 0) return endPlayout(false, "during");
		end(false, "before");
	}

	function engineReply(at: string) {
		setStage({ name: "playout", turn: "engine" });
		getEngine()
			.bestMove(at, REPLY_MOVETIME_MS)
			.then((move) => {
				if (!run.current.alive || run.current.answer) return;
				const next = move === null ? null : play(at, move);
				if (next === null) return endPlayout(false);
				setFen(next);
				setLastMove(move);
				if (gameEnd(next) !== null) return endPlayout(false);
				setStage({ name: "playout", turn: "player" });
			}, engineFailed);
	}

	function startPlayout(at: string, startWin: number) {
		run.current.startWin = startWin;
		setPlayoutView({ moves: [], win: startWin });
		engineReply(at);
	}

	/**
	 * The Drill is found. A play-out follows only for a right first Try,
	 * with or without a Hint, when the rule asks and the position is won
	 * (`focus-rule.missed-wins-playout`).
	 */
	function found(at: string, win: number | null) {
		setMarks(0);
		const a = run.current.attempt;
		const firstTry = !a.wrongTry && !a.shown && !a.timedOut;
		if (rule !== "playout" || !firstTry || gameEnd(at) === "checkmate")
			return end();
		if (win !== null) {
			if (win >= winningLine) return startPlayout(at, win);
			return end();
		}
		setStage({ name: "busy" });
		getEngine()
			.evaluate(at, JUDGE_NODES)
			.then((score) => {
				if (!run.current.alive || stageRef.current.name === "verdict") return;
				const w = winChance(score, colour, sideToMove(at));
				if (w >= winningLine) startPlayout(at, w);
				else end();
			}, engineFailed);
	}

	/**
	 * `solve.wrong-try`: the move shows for about one frame, then the board
	 * goes back to the position before it; no line plays. The first wrong
	 * Try at a step makes the grade final, so the Answer is saved now.
	 */
	function wrongTry(uci: string, before: string, next: string, first: boolean) {
		const r = run.current;
		if (first) {
			r.attempt.wrongTry = true;
			save();
		}
		const lastBefore = lastMove;
		setFen(next);
		setLastMove(uci);
		setMessage(WRONG_TRY_MESSAGE);
		setStage({ name: "busy", takeBack: true });
		later(() => {
			setFen(before);
			setLastMove(lastBefore);
			setStage({ name: "play" });
			restartWait();
		}, TAKE_BACK_MS);
	}

	function solveMove(uci: string, next: string) {
		const r = run.current;
		const before = fen;
		const first = !r.tried.has(step);
		r.tried.add(step);
		if (!r.answer && first) r.moves.push(uci);
		setMessage(null);
		if (drill.kind === "mistake") {
			const { mistake } = drill;
			const judged = judgeMistake(mistake.moveEvals, uci, mistake.colour);
			if (!judged.right) return wrongTry(uci, before, next, first);
			setFen(next);
			setLastMove(uci);
			r.attempt.best = judged.best;
			const score = mistake.moveEvals.find((m) => m.uci === uci);
			if (!score) throw new Error(`${uci} has no stored score`);
			return found(
				next,
				winChance(score, mistake.colour, otherColour(mistake.colour)),
			);
		}
		const { puzzle } = drill;
		const index = 2 * step + 1;
		const judged = judgePuzzleStep(puzzle, index, uci, before);
		if (judged === "wrong") return wrongTry(uci, before, next, first);
		setFen(next);
		setLastMove(uci);
		// A right Try clears the Hint marks (`solve.hint`); the next move
		// to find, after the reply, has none.
		setMarks(0);
		if (puzzle.moves[index] !== uci) r.attempt.best = false;
		if (judged === "found") return found(next, null);
		setStage({ name: "busy" });
		const reply = puzzle.moves[index + 1];
		later(() => {
			if (reply === undefined) return;
			const after = play(next, reply);
			if (after === null) throw new Error(`${reply} is not legal in ${next}`);
			setFen(after);
			setLastMove(reply);
			// A new move to find, the first time it is reached, starts its own clock.
			setStep(step + 1);
			if (step + 1 > r.reached) {
				r.reached = step + 1;
				r.turnAt = Date.now();
			}
			setNow(Date.now());
			setStage({ name: "play" });
		}, PUZZLE_REPLY_MS);
	}

	function playoutMove(uci: string, next: string) {
		const r = run.current;
		r.playoutMoves.push(uci);
		setFen(next);
		setLastMove(uci);
		const ended = gameEnd(next);
		if (ended === "draw") return endPlayout(false);
		const judge = (win: number) => {
			r.winChances.push(win);
			setPlayoutView({ moves: [...r.playoutMoves], win });
			const verdict = playoutVerdict(r.winChances);
			if (verdict === "continue") engineReply(next);
			else endPlayout(verdict === "solved");
		};
		if (ended === "checkmate") return judge(100);
		setStage({ name: "playout", turn: "engine" });
		getEngine()
			.evaluate(next, JUDGE_NODES)
			.then((score) => {
				if (!r.alive || r.answer) return;
				judge(winChance(score, colour, sideToMove(next)));
			}, engineFailed);
	}

	/** `solve.hint`: step 1 marks the piece, step 2 also its target square. */
	function hint() {
		const steps = Math.min(marks + 1, 2) as HintStep;
		setMarks(steps);
		const a = run.current.attempt;
		if (steps > a.hints) a.hints = steps;
	}

	/**
	 * `solve.reset`: back to the Drill's start, step 0, no Hint marks. The
	 * Hints used and a wrong Try still count; no Answer is added. The Time
	 * Trouble clock runs on (`focus-rule.clock-across-tries`); the Rushed
	 * Moves wait starts again (`focus-rule.rushed-each-try`).
	 */
	function reset() {
		clearLater();
		setFen(lineStart);
		setLastMove(introMove);
		setStep(0);
		setMarks(0);
		setMessage(null);
		setSelected(null);
		setPromotion(null);
		setStage({ name: "play" });
		restartWait();
	}

	/** `solve.show-answer`: ends the Drill not Solved. */
	function showAnswer() {
		run.current.attempt.shown = true;
		end();
	}

	const waitLeft =
		rule === "rushed_wait" && stage.name === "play" ? waitUntil - now : 0;
	const clockLeft =
		rule === "clock" &&
		(stage.name === "play" || (stage.name === "busy" && stage.takeBack))
			? run.current.turnAt + CLOCK_MS - now
			: null;
	const playing = stage.name === "play";
	const canMove =
		(playing && waitLeft <= 0) ||
		(stage.name === "playout" && stage.turn === "player");

	function move(uci: string): boolean {
		if (!canMove) return false;
		const next = play(fen, uci);
		if (next === null) return false;
		const r = run.current;
		r.firstMoveAt ??= Date.now();
		setSelected(null);
		if (stage.name === "playout") playoutMove(uci, next);
		else solveMove(uci, next);
		return true;
	}

	function tryMove(from: string, to: string): boolean {
		if (!canMove || !targets(fen, from).includes(to)) return false;
		if (isPromotion(fen, from, to)) {
			setPromotion({ from, to });
			return false;
		}
		return move(from + to);
	}

	// The puzzle's first move is the opponent's (solve.puzzle-moves).
	useEffect(() => {
		if (drill.kind !== "puzzle") return;
		const timer = setTimeout(() => {
			const r = run.current;
			r.shownAt = Date.now();
			r.turnAt = r.shownAt;
			setNow(r.shownAt);
			setWaitUntil(r.shownAt + RUSHED_WAIT_MS);
			setFen(lineStart);
			setLastMove(introMove);
			setStage({ name: "play" });
		}, PUZZLE_INTRO_MS);
		return () => clearTimeout(timer);
	}, [drill.kind, lineStart, introMove]);

	// Countdown and clock ticks (focus-rule.rushed-wait, focus-rule.time-trouble-clock).
	const ticking = waitLeft > 0 || clockLeft !== null;
	useEffect(() => {
		if (!ticking) return;
		const timer = setInterval(() => setNow(Date.now()), TICK_MS);
		return () => clearInterval(timer);
	}, [ticking]);

	// Clock zero ends the Drill not Solved and plays the line.
	useEffect(() => {
		if (clockLeft !== null && clockLeft <= 0) {
			run.current.attempt.timedOut = true;
			end();
		}
	});

	// The line plays out once the Drill has ended (solve.line-on-end).
	const positions = useMemo(
		() => linePositions(lineStart, line),
		[lineStart, line],
	);
	const replaying = stage.name === "verdict" && lineStep < line.length;
	useEffect(() => {
		if (!replaying) return;
		// An interval, not a timeout: the effect runs once per replay, and the
		// line advances one move per tick until `replaying` turns false.
		const timer = setInterval(() => setLineStep((s) => s + 1), LINE_STEP_MS);
		return () => clearInterval(timer);
	}, [replaying]);

	// Leaving a play-out half way is not Solved (focus-rule.missed-wins-playout).
	useEffect(() => {
		const r = run.current;
		const pending = timers.current;
		r.alive = true;
		return () => {
			r.alive = false;
			for (const timer of pending) clearTimeout(timer);
			pending.clear();
			if (stageRef.current.name === "playout" && !r.answer) {
				r.attempt.playout = "failed";
				r.answer = buildAnswer(r, drill.id, rule, true);
				onAnswerRef.current(r.answer);
			}
		};
	}, [drill.id, rule]); // rule is fixed per Drill (useState above)

	const ended = stage.name === "verdict";
	const boardFen = ended ? (positions[lineStep] ?? lineStart) : fen;
	const boardLastMove = ended ? (line[lineStep - 1] ?? null) : lastMove;
	const hinted = marks > 0 && !ended ? hintMove(hintSource(drill), step) : null;
	const squareStyles: Record<string, CSSProperties> = {};
	// The engine's play-out reply is often a quiet move: without the mark
	// the Player cannot tell it was played and that it is their turn.
	if (boardLastMove)
		for (const at of [boardLastMove.slice(0, 2), boardLastMove.slice(2, 4)])
			squareStyles[at] = { background: LAST_MOVE_TINT };
	Object.assign(squareStyles, hintSquareStyles(hinted, marks));
	if (selected) {
		squareStyles[selected] = { boxShadow: "inset 0 0 0 4px var(--ring)" };
		for (const to of targets(fen, selected))
			squareStyles[to] = {
				background:
					"radial-gradient(circle, rgb(0 0 0 / 0.25) 22%, transparent 24%)",
			};
	}
	const trying =
		stage.name === "intro" || stage.name === "play" || stage.name === "busy";

	return (
		<section className="flex flex-col gap-3" data-testid="drill-player">
			<Prompt
				stage={stage}
				colour={colour}
				waitLeft={waitLeft}
				clockLeft={clockLeft}
			/>
			<div
				className="relative aspect-square w-full overflow-hidden rounded-sm"
				data-testid="drill-board"
				data-orientation={colour}
				data-fen={boardFen}
				data-last-move={boardLastMove ?? ""}
				data-hint-from={hinted && marks >= 1 ? hinted.from : ""}
				data-hint-to={hinted && marks >= 2 ? hinted.to : ""}
			>
				<Chessboard
					options={{
						id: "drill",
						position: boardFen,
						boardOrientation: colour,
						allowDragging: canMove,
						allowDrawingArrows: false,
						squareStyles,
						darkSquareStyle: { backgroundColor: "var(--board-dark)" },
						lightSquareStyle: { backgroundColor: "var(--board-light)" },
						canDragPiece: ({ piece }) =>
							canMove &&
							piece.pieceType.startsWith(colour === "white" ? "w" : "b"),
						onPieceDrop: ({ sourceSquare, targetSquare }) => {
							setSelected(null);
							return targetSquare ? tryMove(sourceSquare, targetSquare) : false;
						},
						onSquareClick: ({ square }) => {
							if (!canMove) return;
							if (selected && tryMove(selected, square)) return;
							if (promotion) return;
							setSelected(
								square !== selected && ownPiece(fen, square) ? square : null,
							);
						},
					}}
				/>
				{promotion ? (
					<div
						className="absolute inset-0 flex items-center justify-center gap-2 bg-black/40"
						data-testid="promotion"
					>
						{PROMOTIONS.map((p) => (
							<Button
								key={p}
								variant="secondary"
								data-testid={`promote-${p}`}
								onClick={() => {
									setPromotion(null);
									move(promotion.from + promotion.to + p);
								}}
							>
								{PROMOTION_LABEL[p]}
							</Button>
						))}
						<Button variant="ghost" onClick={() => setPromotion(null)}>
							Cancel
						</Button>
					</div>
				) : null}
			</div>
			{trying ? (
				<TryControls
					message={message}
					hints={marks}
					canHint={playing}
					canReset={playing}
					canShow={playing}
					onHint={hint}
					onReset={reset}
					onShowAnswer={showAnswer}
				/>
			) : null}
			{playoutView && stage.name !== "intro" ? (
				<p
					className="num text-sm"
					data-testid="drill-playout"
					data-moves={playoutView.moves.join(" ")}
					data-turn={stage.name === "playout" ? stage.turn : ""}
				>
					Play-out: {playoutView.moves.length} of 15 moves, win chance{" "}
					{Math.round(playoutView.win)}%
				</p>
			) : null}
			{stage.name === "playout" ? (
				<Button
					variant="outline"
					data-testid="drill-playout-stop"
					onClick={() => endPlayout(false)}
				>
					Stop the play-out
				</Button>
			) : null}
			{stage.name === "verdict" && stage.engineFailed === "before" ? (
				<p role="alert" data-testid="drill-playout-failed">
					The engine did not start on this device, so the play-out did not run.
					Your move counts as Solved.
				</p>
			) : null}
			{stage.name === "verdict" && stage.engineFailed === "during" ? (
				<p role="alert" data-testid="drill-playout-failed">
					The engine on this device stopped during the play-out, so it could not
					finish. The play-out counts as Not solved.
				</p>
			) : null}
			{stage.name === "verdict" ? (
				<Verdict
					drill={drill}
					answer={stage.answer}
					lineStart={lineStart}
					line={line}
					onNext={onNext}
				/>
			) : null}
		</section>
	);
}

/**
 * `answer.records`: `ms` is the time to the first Try; the grade comes from
 * the whole attempt (`schedule.grades-tries`).
 */
function buildAnswer(
	r: Run,
	drillId: DrillId,
	rule: FocusRule,
	playout?: boolean,
): AnswerPayload {
	const { solved, grade } = gradeDrill(r.attempt);
	const answer: AnswerPayload = {
		drillId,
		moves: [...r.moves],
		ms: (r.firstMoveAt ?? Date.now()) - r.shownAt,
		solved,
		grade,
		rule,
		...attemptFields(r.attempt),
	};
	if (playout)
		answer.playout = {
			moves: [...r.playoutMoves],
			peakWin: Math.max(r.startWin, ...r.winChances),
		};
	return answer;
}

function hintSource(drill: PlayableDrill): HintSource {
	return drill.kind === "mistake"
		? {
				kind: "mistake",
				best: bestMoveScore(drill.mistake.moveEvals, drill.mistake.colour).uci,
			}
		: { kind: "puzzle", puzzle: drill.puzzle };
}

function Prompt({
	stage,
	colour,
	waitLeft,
	clockLeft,
}: {
	stage: Stage;
	colour: Colour;
	waitLeft: number;
	clockLeft: number | null;
}) {
	const side = colour === "white" ? "White" : "Black";
	const engineSide = colour === "white" ? "Black" : "White";
	return (
		<div className="flex min-h-9 items-center justify-between gap-3">
			<p className="font-book text-lg" data-testid="drill-prompt">
				{stage.name === "playout"
					? stage.turn === "engine"
						? `The engine is replying as ${engineSide}`
						: `Your move as ${side}: reach 90% within 15 moves`
					: stage.name === "verdict"
						? null
						: `Find the best move for ${side}`}
			</p>
			{waitLeft > 0 ? (
				<p
					className="num rounded-full border px-3 py-1 text-lg"
					data-testid="drill-countdown"
					aria-live="polite"
				>
					{Math.ceil(waitLeft / 1000)}
				</p>
			) : null}
			{clockLeft !== null ? (
				<p
					className="num rounded-md border px-3 py-1 text-lg"
					data-testid="drill-clock"
				>
					0:{String(Math.max(0, Math.ceil(clockLeft / 1000))).padStart(2, "0")}
				</p>
			) : null}
		</div>
	);
}

function Verdict({
	drill,
	answer,
	lineStart,
	line,
	onNext,
}: {
	drill: PlayableDrill;
	answer: AnswerPayload;
	lineStart: string;
	line: string[];
	onNext: () => void;
}) {
	const sans = uciToSan(lineStart, line);
	return (
		<div className="flex flex-col gap-2">
			<p
				className={`text-xl font-semibold ${answer.solved ? "text-gain" : "text-loss"}`}
				data-testid="drill-verdict"
				data-solved={String(answer.solved)}
			>
				{answer.solved ? "Solved" : "Not solved"}
			</p>
			{answer.timedOut ? (
				<p className="text-sm text-ink-soft">The clock ran out.</p>
			) : null}
			{answer.wrongTry ? (
				<p className="text-sm text-ink-soft" data-testid="drill-verdict-reason">
					{FIRST_TRY_WRONG}
				</p>
			) : null}
			<p
				className="font-book"
				data-testid="drill-best-line"
				data-line={line.join(" ")}
			>
				<span className="text-ink-soft">
					{drill.kind === "puzzle" ? "Solution " : "Best "}
				</span>
				<span className="font-semibold">{sans.join(" ")}</span>
			</p>
			{drill.kind === "mistake" ? (
				<>
					<p
						className="font-book"
						data-testid="drill-game-move"
						data-uci={drill.mistake.played}
					>
						<span className="text-ink-soft">In the Game you played </span>
						<span className="font-semibold">
							{uciToSan(drill.mistake.fen, [drill.mistake.played])[0] ??
								drill.mistake.played}
						</span>
					</p>
					<a
						className="text-sm underline underline-offset-4"
						data-testid="drill-game-link"
						href={drill.mistake.url}
						target="_blank"
						rel="noreferrer"
					>
						Open the Game on chess.com
					</a>
				</>
			) : null}
			<Button data-testid="drill-next" onClick={onNext}>
				Next
			</Button>
		</div>
	);
}

/** The Player's side: a Mistake's colour, or the side to move after the puzzle's first move. */
function playerColour(drill: PlayableDrill): Colour {
	return drill.kind === "mistake"
		? drill.mistake.colour
		: otherColour(sideToMove(drill.puzzle.fen));
}

/**
 * Where the Player starts, and the line shown after the verdict from the
 * position the Player moved in (solve.line-on-end). `introMove` is the
 * puzzle's first move, the opponent's, which leads to `lineStart`.
 */
function drillLine(drill: PlayableDrill): {
	startFen: string;
	lineStart: string;
	line: string[];
	introMove: string | null;
} {
	if (drill.kind === "mistake") {
		const { mistake } = drill;
		// The line starts with the move the Drill judges best and the Hint
		// marks; the stored line is used only when it starts with that move.
		const best = bestMoveScore(mistake.moveEvals, mistake.colour).uci;
		return {
			startFen: mistake.fen,
			lineStart: mistake.fen,
			line: mistake.pv[0] === best ? mistake.pv : [best],
			introMove: null,
		};
	}
	const { puzzle } = drill;
	const [first, ...solution] = puzzle.moves;
	if (first === undefined) throw new Error(`puzzle ${puzzle.id} has no moves`);
	const lineStart = play(puzzle.fen, first);
	if (lineStart === null)
		throw new Error(`puzzle ${puzzle.id}: ${first} is not legal`);
	return { startFen: puzzle.fen, lineStart, line: solution, introMove: first };
}
