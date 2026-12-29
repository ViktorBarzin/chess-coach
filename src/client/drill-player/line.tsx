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
 * `opening-drill.answers-every-move`).
 */
import {
	type CSSProperties,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { Chessboard } from "react-chessboard";
import { Button } from "#/components/ui/button";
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
import { useEngine } from "../engine/context";
import { moveGap } from "./line-engine";
import { isPromotion, ownPiece, play, targets } from "./moves";
import { FIRST_TRY_WRONG, hintSquareStyles, TryControls } from "./try-controls";

export const START_FEN =
	"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/** Win chances are floats; a gap this close to the line counts as on it. */
const FLOAT_SLACK = 1e-9;

const WRONG_TRY = "Not your repertoire move. Try again.";

export interface LinePlayerProps {
	line: Line;
	/** Called once per Player move of the line play, when its grade is final. */
	onAnswer: (answer: AnswerPayload) => void;
	/** The Player moves on after the line ends. */
	onDone: () => void;
}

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

/** The wrong Try on the board now, while the engine checks it. */
interface WrongTry {
	/** Counts wrong Tries, so a late engine answer finds its own. */
	id: number;
	good: boolean;
}

function stepDrillId(line: Line, step: LineStep): DrillId {
	return (
		step.drillId ?? openingDrillId(line.colour, step.positionKey, step.uci)
	);
}

export function LinePlayer({ line, onAnswer, onDone }: LinePlayerProps) {
	const getEngine = useEngine();
	const colour = line.colour;
	const [at, setAt] = useState(0);
	const [fen, setFen] = useState(START_FEN);
	const [wrong, setWrong] = useState<WrongTry | null>(null);
	/** Hint marks on the board now; Reset and the next move clear them. */
	const [shownHint, setShownHint] = useState<HintStep>(0);
	/** The move just played; `wrongTry`: its first Try was wrong. */
	const [last, setLast] = useState<{
		step: number;
		solved: boolean;
		wrongTry: boolean;
	} | null>(null);
	const [selected, setSelected] = useState<string | null>(null);
	const states = useRef(new Map<number, StepState>());
	const wrongTries = useRef(0);
	const alive = useRef(true);
	const onAnswerRef = useRef(onAnswer);
	onAnswerRef.current = onAnswer;

	const step = line.steps[at];
	const done = step === undefined;
	const canMove = !done && step.by === "player";

	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);

	// A Player move's time runs from the first time it waits for the Player.
	if (canMove && !states.current.has(at))
		states.current.set(at, {
			hints: 0,
			wrongTry: false,
			shown: false,
			tried: [],
			turnAt: Date.now(),
			firstTryAt: null,
			answered: null,
		});
	const state = canMove ? states.current.get(at) : undefined;

	/** Save the move's Answer once its grade is final; a saved one is never written again. */
	function answer(i: number, s: StepState) {
		const lineStep = line.steps[i];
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
		onAnswerRef.current({
			drillId: stepDrillId(line, lineStep),
			moves: [...s.tried],
			ms: (s.firstTryAt ?? Date.now()) - s.turnAt,
			solved,
			grade,
			rule: "none",
			...attemptFields(attempt),
		});
	}

	const advance = useCallback((next: string) => {
		setFen(next);
		setSelected(null);
		setWrong(null);
		setShownHint(0);
		setAt((a) => a + 1);
	}, []);

	/** The move is played on the board: the line goes on. */
	function finish(i: number, s: StepState, next: string) {
		answer(i, s);
		setLast({
			step: i,
			solved: s.answered?.solved ?? false,
			wrongTry: s.wrongTry,
		});
		advance(next);
	}

	// The opponent's move from the line, at once (US2.2), also after Reset.
	useEffect(() => {
		if (step?.by !== "opponent") return;
		const timer = setTimeout(() => {
			const next = play(fen, step.uci);
			if (next === null) throw new Error(`${step.uci} is not legal in ${fen}`);
			advance(next);
		}, OPPONENT_MOVE_MS);
		return () => clearTimeout(timer);
	}, [step, fen, advance]);

	function move(uci: string): boolean {
		if (!canMove || state === undefined) return false;
		const next = play(fen, uci);
		if (next === null) return false;
		setSelected(null);
		if (state.answered === null) {
			state.firstTryAt ??= Date.now();
			state.tried.push(uci);
		}
		const judged = judgeLineMove(line, at, uci);
		if (judged.right) {
			finish(at, state, next);
			return true;
		}
		// A wrong Try: taken back at once, the Repertoire move stays hidden.
		if (state.answered === null && state.tried.length === 1)
			state.wrongTry = true;
		answer(at, state);
		const id = ++wrongTries.current;
		setWrong({ id, good: false });
		Promise.resolve()
			.then(() => moveGap(getEngine(), fen, judged.expected, uci))
			.then(
				(gap) => {
					if (alive.current && gap <= SOLVE_POINTS + FLOAT_SLACK)
						setWrong((w) => (w?.id === id ? { id, good: true } : w));
				},
				(error: unknown) => {
					// The note is a courtesy; the Try is judged without it.
					if (alive.current)
						console.error("line player: the device engine failed", error);
				},
			);
		return false;
	}

	function tryMove(from: string, to: string): boolean {
		if (!canMove || !targets(fen, from).includes(to)) return false;
		// Openings to move 12 hardly promote; a promotion takes a queen.
		return move(from + to + (isPromotion(fen, from, to) ? "q" : ""));
	}

	function onHint() {
		if (!canMove || state === undefined || shownHint >= 2) return;
		const steps = (shownHint + 1) as HintStep;
		setShownHint(steps);
		// A Hint after the Answer was saved shows, but changes nothing.
		if (state.answered === null && steps > state.hints) state.hints = steps;
	}

	function onShowAnswer() {
		if (!canMove || state === undefined) return;
		const next = play(fen, step.uci);
		if (next === null) throw new Error(`${step.uci} is not legal in ${fen}`);
		state.shown ||= state.answered === null;
		finish(at, state, next);
	}

	function onReset() {
		setFen(START_FEN);
		setSelected(null);
		setWrong(null);
		setShownHint(0);
		setLast(null);
		setAt(0);
	}

	const hint =
		canMove && shownHint > 0
			? hintMove({ kind: "line", uci: step.uci }, 0)
			: null;
	const squareStyles: Record<string, CSSProperties> = hintSquareStyles(
		hint,
		shownHint,
	);
	if (selected) {
		squareStyles[selected] = { boxShadow: "inset 0 0 0 4px var(--ring)" };
		for (const to of targets(fen, selected))
			squareStyles[to] = {
				background:
					"radial-gradient(circle, rgb(0 0 0 / 0.25) 22%, transparent 24%)",
			};
	}
	const side = colour === "white" ? "White" : "Black";
	const playerSteps = line.steps.filter((s) => s.by === "player").length;
	const solvedCount = [...states.current.values()].filter(
		(s) => s.answered?.solved,
	).length;

	return (
		<section
			className="flex flex-col gap-3"
			data-testid="line-player"
			data-line={line.steps.map((s) => s.uci).join(" ")}
		>
			<div className="flex min-h-9 items-center justify-between gap-3">
				<p className="font-book text-lg" data-testid="line-prompt">
					{done
						? "Line done"
						: step.by === "player"
							? `Your Repertoire move as ${side}`
							: "Opponent to move"}
				</p>
				<p className="num text-sm text-ink-soft">
					Move {Math.min(at, line.steps.length - 1) + 1} of {line.steps.length}
				</p>
			</div>
			<div
				className="relative aspect-square w-full overflow-hidden rounded-sm"
				data-testid="drill-board"
				data-orientation={colour}
				data-fen={fen}
				data-step={at}
				data-hint-from={hint?.from ?? ""}
				data-hint-to={hint && shownHint === 2 ? hint.to : ""}
			>
				<Chessboard
					options={{
						id: "line",
						position: fen,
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
							setSelected(
								square !== selected && ownPiece(fen, square) ? square : null,
							);
						},
					}}
				/>
			</div>
			{last && !wrong ? (
				<p
					className={`font-semibold ${last.solved ? "text-gain" : "text-loss"}`}
					data-testid="line-verdict"
					data-solved={String(last.solved)}
					data-step={last.step}
				>
					{last.solved ? "Solved" : "Not solved"}
				</p>
			) : null}
			{last?.wrongTry && !wrong ? (
				<p className="text-sm text-ink-soft" data-testid="line-verdict-reason">
					{FIRST_TRY_WRONG}
				</p>
			) : null}
			{done ? (
				<div className="flex flex-col gap-2" data-testid="line-done">
					<p className="font-book">
						{solvedCount} of {playerSteps}{" "}
						{playerSteps === 1 ? "move" : "moves"} Solved in this line.
					</p>
					<Button data-testid="drill-next" onClick={onDone}>
						Next
					</Button>
				</div>
			) : (
				<TryControls
					message={wrong ? WRONG_TRY : null}
					note={
						wrong?.good ? (
							<p className="text-sm" data-testid="line-good-move">
								A good move, but not your repertoire move.
							</p>
						) : null
					}
					hints={shownHint}
					canHint={canMove}
					canReset={at > 0}
					canShow={canMove}
					onHint={onHint}
					onReset={onReset}
					onShowAnswer={onShowAnswer}
				/>
			)}
		</section>
	);
}
