/**
 * Plays one Opening Drill line from move 1 (plan 003, "Opening Drills"):
 * the app plays the opponent's moves from the line after OPPONENT_MOVE_MS
 * (`opening-drill.line-play`, US2.2), each Player move is judged by
 * `judgeLineMove` (`opening-drill.solve`), and after another move the
 * Player sees the Repertoire move and whether their move was within 5
 * points of it, then must play the Repertoire move to go on
 * (`opening-drill.wrong-move`). Each Player step gives one Answer to its
 * own Opening Drill (`opening-drill.answers-every-move`).
 */
import {
	type CSSProperties,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { Chessboard } from "react-chessboard";
import { uciToSan } from "#/components/format";
import { Button } from "#/components/ui/button";
import { openingDrillId } from "#/domain/drill-id";
import { judgeLineMove } from "#/domain/opening-lines";
import {
	type Line,
	type LineStep,
	OPPONENT_MOVE_MS,
} from "#/domain/repertoire-types";
import {
	type AnswerPayload,
	type DrillId,
	SOLVE_POINTS,
} from "#/domain/training-types";
import { useEngine } from "../engine/context";
import { moveGap } from "./line-engine";
import { isPromotion, ownPiece, play, targets } from "./moves";

export const START_FEN =
	"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/** Win chances are floats; a gap this close to the line counts as on it. */
const FLOAT_SLACK = 1e-9;

export interface LinePlayerProps {
	line: Line;
	/** Called once per Player step, when the Repertoire move is played (or the line is left). */
	onAnswer: (answer: AnswerPayload) => void;
	/** The Player moves on after the line ends. */
	onDone: () => void;
}

/** After a move other than the Repertoire move. */
interface Miss {
	played: string;
	expected: string;
	/** Points the played move gives up; null while the engine checks; "failed" when it could not. */
	gap: number | null | "failed";
}

/** The Player's tries at the step on the board. */
interface StepRun {
	tried: string[];
	turnAt: number;
	firstMoveAt: number | null;
	missed: boolean;
	answered: boolean;
}

function stepDrillId(line: Line, step: LineStep): DrillId {
	return (
		step.drillId ?? openingDrillId(line.colour, step.positionKey, step.uci)
	);
}

function freshRun(): StepRun {
	return {
		tried: [],
		turnAt: Date.now(),
		firstMoveAt: null,
		missed: false,
		answered: false,
	};
}

export function LinePlayer({ line, onAnswer, onDone }: LinePlayerProps) {
	const getEngine = useEngine();
	const colour = line.colour;
	const [at, setAt] = useState(0);
	const [fen, setFen] = useState(START_FEN);
	const [miss, setMiss] = useState<Miss | null>(null);
	const [last, setLast] = useState<{ step: number; solved: boolean } | null>(
		null,
	);
	const [selected, setSelected] = useState<string | null>(null);
	const results = useRef<boolean[]>([]);
	const run = useRef<StepRun>(freshRun());
	const alive = useRef(true);
	const onAnswerRef = useRef(onAnswer);
	onAnswerRef.current = onAnswer;

	const step = line.steps[at];
	const done = step === undefined;
	const canMove = !done && step.by === "player";

	function answer(s: LineStep, solved: boolean, grade: AnswerPayload["grade"]) {
		const r = run.current;
		if (r.answered) return;
		r.answered = true;
		onAnswerRef.current({
			drillId: stepDrillId(line, s),
			moves: [...r.tried],
			ms: (r.firstMoveAt ?? Date.now()) - r.turnAt,
			solved,
			grade,
			rule: "none",
		});
	}

	const advance = useCallback((next: string) => {
		setFen(next);
		setSelected(null);
		setMiss(null);
		run.current = freshRun();
		setAt((a) => a + 1);
	}, []);

	// The opponent's move from the line, at once (US2.2).
	useEffect(() => {
		if (step?.by !== "opponent") return;
		const timer = setTimeout(() => {
			const next = play(fen, step.uci);
			if (next === null) throw new Error(`${step.uci} is not legal in ${fen}`);
			advance(next);
		}, OPPONENT_MOVE_MS);
		return () => clearTimeout(timer);
	}, [step, fen, advance]);

	/** Leaving after a wrong move still records that step's Answer. */
	const leave = useRef(() => {});
	leave.current = () => {
		if (step && run.current.missed) answer(step, false, "again");
	};
	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
			leave.current();
		};
	}, []);

	function move(uci: string): boolean {
		if (!canMove || step === undefined) return false;
		const next = play(fen, uci);
		if (next === null) return false;
		const r = run.current;
		r.firstMoveAt ??= Date.now();
		r.tried.push(uci);
		setSelected(null);
		if (uci === step.uci) {
			const judged = judgeLineMove(line, at, uci);
			const solved = !r.missed && judged.solved;
			if (!r.missed) {
				results.current.push(solved);
				setLast({ step: at, solved });
			}
			answer(step, solved, r.missed ? "again" : judged.grade);
			advance(next);
			return true;
		}
		if (r.missed) return false;
		// Another move: Not solved; the board stays until the Repertoire move.
		const judged = judgeLineMove(line, at, uci);
		r.missed = true;
		results.current.push(false);
		setLast({ step: at, solved: false });
		setMiss({ played: uci, expected: judged.expected, gap: null });
		Promise.resolve()
			.then(() => moveGap(getEngine(), fen, judged.expected, uci))
			.then(
				(gap) => {
					if (alive.current)
						setMiss((m) => (m && m.played === uci ? { ...m, gap } : m));
				},
				(error: unknown) => {
					if (!alive.current) return;
					console.error("line player: the device engine failed", error);
					setMiss((m) => (m && m.played === uci ? { ...m, gap: "failed" } : m));
				},
			);
		return false;
	}

	function tryMove(from: string, to: string): boolean {
		if (!canMove || !targets(fen, from).includes(to)) return false;
		// Openings to move 12 hardly promote; a promotion takes a queen.
		return move(from + to + (isPromotion(fen, from, to) ? "q" : ""));
	}

	const squareStyles: Record<string, CSSProperties> = {};
	if (selected) {
		squareStyles[selected] = { boxShadow: "inset 0 0 0 4px var(--ring)" };
		for (const to of targets(fen, selected))
			squareStyles[to] = {
				background:
					"radial-gradient(circle, rgb(0 0 0 / 0.25) 22%, transparent 24%)",
			};
	}
	const arrows = miss
		? [
				{
					startSquare: miss.played.slice(0, 2),
					endSquare: miss.played.slice(2, 4),
					color: "#c0392bcc",
				},
				{
					startSquare: miss.expected.slice(0, 2),
					endSquare: miss.expected.slice(2, 4),
					color: "#2e8b57cc",
				},
			]
		: [];
	const side = colour === "white" ? "White" : "Black";
	const playerSteps = line.steps.filter((s) => s.by === "player").length;
	const solvedCount = results.current.filter(Boolean).length;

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
			>
				<Chessboard
					options={{
						id: "line",
						position: fen,
						boardOrientation: colour,
						allowDragging: canMove,
						allowDrawingArrows: false,
						arrows,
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
			{last && !miss ? (
				<p
					className={`font-semibold ${last.solved ? "text-gain" : "text-loss"}`}
					data-testid="line-verdict"
					data-solved={String(last.solved)}
					data-step={last.step}
				>
					{last.solved ? "Solved" : "Not solved"}
				</p>
			) : null}
			{miss ? <MissNote fen={fen} miss={miss} /> : null}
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
			) : null}
		</section>
	);
}

function MissNote({ fen, miss }: { fen: string; miss: Miss }) {
	const san = (uci: string) => uciToSan(fen, [uci])[0] ?? uci;
	const within =
		typeof miss.gap === "number"
			? miss.gap <= SOLVE_POINTS + FLOAT_SLACK
			: undefined;
	return (
		<div className="flex flex-col gap-1" data-testid="line-miss">
			<p
				className="font-semibold text-loss"
				data-testid="line-verdict"
				data-solved="false"
			>
				Not solved
			</p>
			<p data-testid="line-expected" data-uci={miss.expected}>
				<span className="text-ink-soft">Your Repertoire move is </span>
				<span className="font-semibold">{san(miss.expected)}</span>
				<span className="text-ink-soft">. Play it to go on.</span>
			</p>
			<p
				className="text-sm"
				data-testid="line-gap"
				data-within={within === undefined ? undefined : String(within)}
				data-played={miss.played}
			>
				{miss.gap === null
					? `Checking ${san(miss.played)} with the engine...`
					: miss.gap === "failed"
						? `The engine on this device could not check ${san(miss.played)}.`
						: within
							? `${san(miss.played)} is within ${SOLVE_POINTS} points of it.`
							: `${san(miss.played)} is not within ${SOLVE_POINTS} points of it.`}
			</p>
		</div>
	);
}
