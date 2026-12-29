/**
 * Plays one Mistake or Puzzle Drill on the device: the board, the Focus
 * rule, the verdict and the line replay (plan 002, "Solve" and "Focus play
 * rules"). No network call sits between a move and its verdict
 * (`outcome.instant-verdict`): Mistake Drills are judged on the stored win
 * chances, Puzzle Drills on the solution, play-outs by the device engine.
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
import { judgeMistake, judgePuzzleStep } from "#/domain/solve";
import {
	type AnswerPayload,
	CLOCK_MS,
	type DrillId,
	type FocusRule,
	type Grade,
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
	/** Called once with the Answer when the verdict is known. */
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
const TICK_MS = 100;
/** The last move's squares: --brass at 40%, over the square's colour. */
const LAST_MOVE_TINT = "rgba(154, 115, 24, 0.4)";
const PROMOTIONS = ["q", "r", "b", "n"] as const;
const PROMOTION_LABEL = { q: "Queen", r: "Rook", b: "Bishop", n: "Knight" };

type Stage =
	| { name: "intro" }
	| { name: "play" }
	/** The app is replying or the engine is judging. */
	| { name: "busy" }
	| { name: "playout"; turn: "player" | "engine" }
	/**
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
	moves: string[];
	shownAt: number;
	turnAt: number;
	firstMoveAt: number | null;
	grade: Grade;
	playoutMoves: string[];
	winChances: number[];
	startWin: number;
	answered: boolean;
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
	const [now, setNow] = useState(() => Date.now());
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
		grade: "again",
		playoutMoves: [],
		winChances: [],
		startWin: 0,
		answered: false,
		alive: true,
	});
	const stageRef = useRef(stage);
	stageRef.current = stage;
	const onAnswerRef = useRef(onAnswer);
	onAnswerRef.current = onAnswer;

	function finish(result: AnswerResult, engineFailed?: "before" | "during") {
		const r = run.current;
		if (r.answered) return;
		r.answered = true;
		const answer = buildAnswer(r, drill.id, rule, result);
		onAnswerRef.current(answer);
		setSelected(null);
		setPromotion(null);
		setLineStep(0);
		setFen(lineStart);
		setStage({ name: "verdict", answer, engineFailed });
	}

	function finishPlayout(solved: boolean, engineFailed?: "during") {
		finish(
			{
				solved,
				grade: solved ? run.current.grade : "again",
				playout: true,
			},
			engineFailed,
		);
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
		if (run.current.playoutMoves.length > 0)
			return finishPlayout(false, "during");
		finish({ solved: true, grade: run.current.grade }, "before");
	}

	function engineReply(at: string) {
		setStage({ name: "playout", turn: "engine" });
		getEngine()
			.bestMove(at, REPLY_MOVETIME_MS)
			.then((move) => {
				if (!run.current.alive || run.current.answered) return;
				const next = move === null ? null : play(at, move);
				if (next === null) return finishPlayout(false);
				setFen(next);
				setLastMove(move);
				if (gameEnd(next) !== null) return finishPlayout(false);
				setStage({ name: "playout", turn: "player" });
			}, engineFailed);
	}

	function startPlayout(at: string, startWin: number, grade: Grade) {
		const r = run.current;
		r.grade = grade;
		r.startWin = startWin;
		setPlayoutView({ moves: [], win: startWin });
		engineReply(at);
	}

	/** After a Solving move: a play-out when the rule asks and the position is won. */
	function afterSolve(at: string, grade: Grade, win: number | null) {
		run.current.grade = grade;
		if (rule !== "playout") return finish({ solved: true, grade });
		if (gameEnd(at) === "checkmate") return finish({ solved: true, grade });
		if (win !== null) {
			if (win >= winningLine) return startPlayout(at, win, grade);
			return finish({ solved: true, grade });
		}
		setStage({ name: "busy" });
		getEngine()
			.evaluate(at, JUDGE_NODES)
			.then((score) => {
				if (!run.current.alive || run.current.answered) return;
				const w = winChance(score, colour, sideToMove(at));
				if (w >= winningLine) startPlayout(at, w, grade);
				else finish({ solved: true, grade });
			}, engineFailed);
	}

	function solveMove(uci: string, next: string) {
		const r = run.current;
		const before = fen;
		r.moves.push(uci);
		setFen(next);
		setLastMove(uci);
		if (drill.kind === "mistake") {
			const { mistake } = drill;
			const judged = judgeMistake(mistake.moveEvals, uci, mistake.colour);
			if (!judged.solved) return finish({ solved: false, grade: "again" });
			const score = mistake.moveEvals.find((m) => m.uci === uci);
			if (!score) throw new Error(`${uci} has no stored score`);
			return afterSolve(
				next,
				judged.grade,
				winChance(score, mistake.colour, otherColour(mistake.colour)),
			);
		}
		const { puzzle } = drill;
		const index = 2 * (r.moves.length - 1) + 1;
		const step = judgePuzzleStep(puzzle, index, uci, before);
		if (step === "failed") return finish({ solved: false, grade: "again" });
		if (step === "solved") {
			const exact = r.moves.every((m, i) => puzzle.moves[2 * i + 1] === m);
			return afterSolve(next, exact ? "good" : "hard", null);
		}
		setStage({ name: "busy" });
		const reply = puzzle.moves[index + 1];
		setTimeout(() => {
			if (!r.alive || r.answered || reply === undefined) return;
			const after = play(next, reply);
			if (after === null) throw new Error(`${reply} is not legal in ${next}`);
			setFen(after);
			setLastMove(reply);
			r.turnAt = Date.now();
			setNow(r.turnAt);
			setStage({ name: "play" });
		}, PUZZLE_REPLY_MS);
	}

	function playoutMove(uci: string, next: string) {
		const r = run.current;
		r.playoutMoves.push(uci);
		setFen(next);
		setLastMove(uci);
		const end = gameEnd(next);
		if (end === "draw") return finishPlayout(false);
		const judge = (win: number) => {
			r.winChances.push(win);
			setPlayoutView({ moves: [...r.playoutMoves], win });
			const verdict = playoutVerdict(r.winChances);
			if (verdict === "continue") engineReply(next);
			else finishPlayout(verdict === "solved");
		};
		if (end === "checkmate") return judge(100);
		setStage({ name: "playout", turn: "engine" });
		getEngine()
			.evaluate(next, JUDGE_NODES)
			.then((score) => {
				if (!r.alive || r.answered) return;
				judge(winChance(score, colour, sideToMove(next)));
			}, engineFailed);
	}

	const waitLeft =
		rule === "rushed_wait" &&
		stage.name === "play" &&
		run.current.moves.length === 0
			? run.current.shownAt + RUSHED_WAIT_MS - now
			: 0;
	const clockLeft =
		rule === "clock" && stage.name === "play"
			? run.current.turnAt + CLOCK_MS - now
			: null;
	const canMove =
		(stage.name === "play" && waitLeft <= 0) ||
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

	useEffect(() => {
		if (clockLeft !== null && clockLeft <= 0)
			finish({ solved: false, grade: "again", timedOut: true });
	});

	// The best line plays out after the verdict (solve.shows-line).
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
		r.alive = true;
		return () => {
			r.alive = false;
			if (stageRef.current.name === "playout" && !r.answered) {
				r.answered = true;
				onAnswerRef.current(
					buildAnswer(r, drill.id, rule, {
						solved: false,
						grade: "again",
						playout: true,
					}),
				);
			}
		};
	}, [drill.id, rule]); // rule is fixed per Drill (useState above)

	const boardFen =
		stage.name === "verdict" ? (positions[lineStep] ?? lineStart) : fen;
	const boardLastMove =
		stage.name === "verdict" ? (line[lineStep - 1] ?? null) : lastMove;
	const squareStyles: Record<string, CSSProperties> = {};
	// The engine's play-out reply is often a quiet move: without the mark
	// the Player cannot tell it was played and that it is their turn.
	if (boardLastMove)
		for (const at of [boardLastMove.slice(0, 2), boardLastMove.slice(2, 4)])
			squareStyles[at] = { background: LAST_MOVE_TINT };
	if (selected) {
		squareStyles[selected] = { boxShadow: "inset 0 0 0 4px var(--ring)" };
		for (const to of targets(fen, selected))
			squareStyles[to] = {
				background:
					"radial-gradient(circle, rgb(0 0 0 / 0.25) 22%, transparent 24%)",
			};
	}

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
					onClick={() => finishPlayout(false)}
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

interface AnswerResult {
	solved: boolean;
	grade: Grade;
	timedOut?: boolean;
	playout?: boolean;
}

/** `answer.records`: `ms` is the time to the first move. */
function buildAnswer(
	r: Run,
	drillId: DrillId,
	rule: FocusRule,
	result: AnswerResult,
): AnswerPayload {
	const answer: AnswerPayload = {
		drillId,
		moves: [...r.moves],
		ms: (r.firstMoveAt ?? Date.now()) - r.shownAt,
		solved: result.solved,
		grade: result.grade,
		rule,
	};
	if (result.timedOut) answer.timedOut = true;
	if (result.playout)
		answer.playout = {
			moves: [...r.playoutMoves],
			peakWin: Math.max(r.startWin, ...r.winChances),
		};
	return answer;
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
 * position the Player moved in (solve.shows-line). `introMove` is the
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
		return {
			startFen: mistake.fen,
			lineStart: mistake.fen,
			line: mistake.pv.length > 0 ? mistake.pv : [mistake.best],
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
