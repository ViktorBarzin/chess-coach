/**
 * One showing of a Mistake or Puzzle Drill, played on the device (plan 002,
 * "Solve", "Combination", "Review" and "Focus play rules"). A plain object
 * with a snapshot, so the Session page keeps its one board mounted while a
 * new run takes over for each Drill (`layout.no-shift`): `useDrillPlayer`
 * makes one run per Drill and renders its snapshot.
 *
 * No network call sits between a move and its verdict
 * (`outcome.instant-verdict`): first moves and moves on the stored
 * Combination line are judged on stored win chances, Puzzle Drills on the
 * solution, and Combination moves off the line, play-outs and the Review's
 * continuation by the device engine (ADR 0004).
 *
 * One Answer per showing (`answer.one-per-showing`), saved as soon as its
 * grade is final (`answer.when-final`): at a first-move wrong Try, Show
 * answer or clock zero; at the first wrong first Try, Show answer or clock
 * zero at a later Combination move when no play-out follows (a Hint there
 * keeps the Drill Solved, so it does not make the grade final); else when
 * the Drill ends, or after the play-out. A
 * showing left before that writes nothing. The Drill ends in its Review and
 * stays on the board until the Player taps Next.
 */
import { uciToSan } from "#/components/format";
import {
	type ComboPosition,
	comboAsked,
	judgeComboMove,
	nextPosition,
	storedContinuation,
} from "#/domain/combination";
import { focusRuleFor, playoutVerdict } from "#/domain/focus-rule";
import {
	attemptFields,
	bestMoveScore,
	gradeDrill,
	hintMove,
	judgeMistake,
	judgePuzzleStep,
} from "#/domain/solve";
import {
	type AnswerPayload,
	type Attempt,
	CLOCK_MS,
	COMBO_MAX_MOVES,
	type ComboAttempt,
	type ComboSlip,
	type DrillId,
	type FocusRule,
	type HintStep,
	type PuzzleInfo,
	RUSHED_WAIT_MS,
} from "#/domain/training-types";
import type { Candidate, Colour } from "#/domain/types";
import { winChance } from "#/domain/win-chance";
import type { MistakeDrillView } from "#/lib/views";
import { type Engine, JUDGE_NODES, REPLY_MOVETIME_MS } from "../engine/engine";
import {
	type DeviceSearch,
	deviceContinuation,
	deviceReply,
	judgeDeviceMove,
	searchPosition,
} from "./device-judge";
import { gameEnd, linePositions, otherColour, play, sideToMove } from "./moves";
import type { ReviewLine } from "./review";

/** A Drill the board can play. Opening Drills are played as lines (line.tsx). */
export type PlayableDrill =
	| { kind: "mistake"; id: DrillId; mistake: MistakeDrillView }
	| { kind: "puzzle"; id: DrillId; puzzle: PuzzleInfo };

/** The puzzle's first move (the opponent's) is played after this. */
export const PUZZLE_INTRO_MS = 600;
/** The app plays a puzzle reply, or a reply on the stored Combination line, after this. */
export const PUZZLE_REPLY_MS = 400;
/** A wrong Try stays on the board this long (about one frame), then is taken back. */
export const TAKE_BACK_MS = 16;
/** `solve.wrong-try` */
export const WRONG_TRY_MESSAGE = "Not the best move. Try again.";
/** The status while the device engine searches or judges (`combo.off-line`). */
export const THINKING_MESSAGE = "Thinking...";
const TICK_MS = 100;

export type Stage =
	| { name: "intro" }
	| { name: "play" }
	/** The app is replying, or a wrong Try is being taken back (`takeBack`: the clock runs on). */
	| { name: "busy"; takeBack?: true }
	/** The device engine searches the position, judges a Try or picks a reply. */
	| { name: "thinking" }
	| { name: "playout"; turn: "player" | "engine" }
	| { name: "review" };

/** What the status line says during play. */
export type Status =
	| { kind: "wrong"; text: string }
	| { kind: "good"; move: string; reply: string }
	| { kind: "thinking" }
	| { kind: "hint" };

/** The end of the Drill: its Answer and its Review. */
export interface DrillEnd {
	answer: AnswerPayload;
	line: ReviewLine;
	/** The Review's continuation is still being searched by the device engine. */
	pending: boolean;
	/**
	 * The device engine failed: `before` a play-out started (graded on the
	 * Solving move), `during` it (Not solved), or during a `combo`
	 * (`combo.off-line`: the Combination ended at the last right move).
	 */
	engineFailed?: "before" | "during" | "combo";
	/** `review.best-named`: the engine's best first move, when the Player's right first move was another. */
	bestNamed: string | null;
}

export interface DrillSnapshot {
	stage: Stage;
	fen: string;
	lastMove: string | null;
	animate: boolean;
	/** The Player move to find, 0 for the first. */
	step: number;
	/** How many Player moves the Drill asks for, when it asks for more than one. */
	movesToFind: number | null;
	marks: HintStep;
	/** The move the Hint marks, while it marks one. */
	hint: { from: string; to: string } | null;
	status: Status | null;
	/** Rushed Moves: ms until the board takes a move. */
	waitLeft: number;
	/** Time Trouble: ms left on the clock, null when no clock shows. */
	clockLeft: number | null;
	canMove: boolean;
	canHint: boolean;
	canReset: boolean;
	canShow: boolean;
	playout: { moves: string[]; win: number } | null;
	/** UCI, every half-move on the board from the start, in play. */
	moves: string[];
	end: DrillEnd | null;
}

export interface DrillRunInput {
	drill: PlayableDrill;
	/** The Focus this week; the rule is `focusRuleFor(drill.kind, focus)`, fixed for the run. */
	focus: Candidate | null;
	/** Win chance at or above which a Missed Wins play-out starts. */
	winningLine: number;
	engine: () => Engine;
	/** Called once per showing, with the Answer, as soon as its grade is final. */
	onAnswer: (answer: AnswerPayload) => void;
}

type Outcome = "right" | ComboSlip;

interface Combo {
	/** The Player has left the stored line on the board now. */
	offLine: boolean;
	/** The Player left it at some point of this showing (`answer.combination`). */
	everOffLine: boolean;
	/** The Combination went past its first move. */
	started: boolean;
	/**
	 * The first outcome at each later move number (`combo.reset`). A Hint
	 * comes before the move's first Try, so a wrong first Try or Show answer
	 * after it replaces it.
	 */
	outcomes: Map<number, Outcome>;
	/** The stored position of the move to find, while on the line. */
	position: Extract<ComboPosition, { on: "line" }> | null;
	/** The device engine's search of the move to find, off the line. */
	search: { fen: string; result: DeviceSearch | null } | null;
	/** The Combination is over (`asked` reached, the line or the game ended). */
	ended: boolean;
}

/** Time Trouble: one clock, paused while the opponent replies or the engine judges. */
interface Clock {
	budget: number;
	spent: number;
	since: number | null;
}

export class DrillRun {
	readonly drill: PlayableDrill;
	readonly rule: FocusRule;
	readonly colour: Colour;
	/** The position the Player starts from; after the opponent's first move for a puzzle. */
	readonly lineStart: string;
	readonly introMove: string | null;
	private readonly input: DrillRunInput;
	private readonly listeners = new Set<() => void>();
	private snap: DrillSnapshot;

	private fen: string;
	private lastMove: string | null;
	private animate = false;
	private stage: Stage;
	private step = 0;
	private marks: HintStep = 0;
	private status: Status | null = null;
	private now = Date.now();
	private waitUntil: number;
	/** The position a wrong Try on the board goes back to. */
	private takeBackTo: { fen: string; lastMove: string | null } | null = null;
	private clock: Clock = { budget: CLOCK_MS, spent: 0, since: null };
	/** Every half-move on the board from `lineStart`: the Review's moves. */
	private boardMoves: string[] = [];
	/** The Player's moves on the board now (Show answer moves included). */
	private playerMoves: string[] = [];
	/** The first Try at each move to find, up to the save (`answer.records`). */
	private firstTries: string[] = [];
	private tried = new Set<number>();
	/** The furthest puzzle step reached; a Reset does not start its clock again. */
	private reached = 0;
	private shownAt = Date.now();
	private firstMoveAt: number | null = null;
	private attempt: Attempt = {
		wrongTry: false,
		shown: false,
		timedOut: false,
		hints: 0,
		best: true,
	};
	private combo: Combo | null = null;
	/** Missed Wins: the win chance after a qualifying first move; the play-out follows. */
	private playoutWin: number | null = null;
	private playoutMoves: string[] = [];
	private winChances: number[] = [];
	private startWin = 0;
	private answer: AnswerPayload | null = null;
	private end: DrillEnd | null = null;
	private alive = false;
	/** Bumped by Reset and the end, so a late engine answer finds it is stale. */
	private epoch = 0;
	private timers = new Set<ReturnType<typeof setTimeout>>();
	private ticker: ReturnType<typeof setInterval> | null = null;

	constructor(input: DrillRunInput) {
		this.input = input;
		this.drill = input.drill;
		this.rule = focusRuleFor(input.drill.kind, input.focus);
		const start = startOf(input.drill);
		this.colour = start.colour;
		this.lineStart = start.lineStart;
		this.introMove = start.introMove;
		this.fen = start.startFen;
		this.lastMove = null;
		this.stage =
			input.drill.kind === "puzzle" ? { name: "intro" } : { name: "play" };
		this.waitUntil = this.shownAt + RUSHED_WAIT_MS;
		if (input.drill.kind === "mistake") this.clock.since = this.shownAt;
		if (input.drill.kind === "mistake" && comboAsked(input.drill.mistake) > 1)
			this.combo = {
				offLine: false,
				everOffLine: false,
				started: false,
				outcomes: new Map(),
				position: null,
				search: null,
				ended: false,
			};
		this.snap = this.build();
	}

	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	getSnapshot = () => this.snap;

	/** Starts the run's timers; called when the run is on the board. */
	start() {
		if (this.alive) return;
		this.alive = true;
		if (this.stage.name === "intro")
			this.later(() => this.introDone(), PUZZLE_INTRO_MS);
		this.emit();
	}

	/**
	 * The run leaves the board. Leaving a play-out half way is Not solved
	 * (`focus-rule.missed-wins-playout`); anything else left before its
	 * Answer was saved writes nothing.
	 */
	dispose() {
		if (!this.alive) return;
		this.alive = false;
		this.clearLater();
		this.stopTicker();
		if (this.stage.name === "playout" && !this.answer) {
			this.attempt.playout = "failed";
			this.answer = this.buildAnswer(true);
			this.input.onAnswer(this.answer);
		}
	}

	// ----- the Player's actions -----

	/** A move on the board; false when the board did not take it. */
	move = (uci: string): boolean => {
		if (!this.alive) return false;
		if (this.stage.name === "playout") {
			if (this.stage.turn !== "player") return false;
			const next = play(this.fen, uci);
			if (next === null) return false;
			this.playoutMove(uci, next);
			return true;
		}
		if (this.stage.name !== "play" || this.waitUntilLeft() > 0) return false;
		const next = play(this.fen, uci);
		if (next === null) return false;
		this.firstMoveAt ??= Date.now();
		this.solveMove(uci, next);
		return true;
	};

	/** `solve.hint`, `combo.hint`: step 1 marks the piece, step 2 also its target square. */
	hint = () => {
		if (!this.snap.canHint) return;
		const steps = Math.min(this.marks + 1, 2) as HintStep;
		this.marks = steps;
		if (this.step > 0 && this.drill.kind === "mistake") this.slip("hint");
		else if (steps > this.attempt.hints) this.attempt.hints = steps;
		this.status = steps === 1 ? { kind: "hint" } : null;
		this.emit();
	};

	/**
	 * `solve.reset`, `combo.reset`: back to the Drill's start, the first move
	 * to find, no Hint marks. The Hints used, a wrong Try and each later
	 * move's first outcome still count; no Answer is added. The clock runs
	 * on (`focus-rule.clock-across-tries`); the Rushed Moves wait starts
	 * again (`focus-rule.rushed-each-try`).
	 */
	reset = () => {
		if (!this.snap.canReset) return;
		this.epoch += 1;
		this.clearLater();
		this.fen = this.lineStart;
		this.lastMove = this.introMove;
		this.animate = false;
		this.step = 0;
		this.marks = 0;
		this.status = null;
		this.boardMoves = [];
		this.playerMoves = [];
		if (this.combo) {
			this.combo.offLine = false;
			this.combo.position = null;
			this.combo.search = null;
		}
		this.stage = { name: "play" };
		this.clockRun();
		this.restartWait();
		this.emit();
	};

	/** `solve.show-answer`, `combo.show-answer`. */
	showAnswer = () => {
		if (!this.snap.canShow) return;
		if (this.drill.kind === "mistake" && this.step > 0) {
			const best = this.comboBest();
			if (best === null) return;
			this.slip("shown");
			const next = play(this.fen, best);
			if (next === null) throw new Error(`${best} is not legal in ${this.fen}`);
			this.rightComboMove(best, next);
			return;
		}
		this.attempt.shown = true;
		this.finishShown();
	};

	/** Stops a Missed Wins play-out: Not solved. */
	stopPlayout = () => {
		if (this.stage.name === "playout") this.endPlayout(false);
	};

	// ----- moves -----

	private solveMove(uci: string, next: string) {
		const before = this.fen;
		const first = !this.tried.has(this.step);
		this.tried.add(this.step);
		if (!this.answer && first) this.firstTries.push(uci);
		this.status = null;
		const { drill } = this;
		if (drill.kind === "mistake") {
			if (this.step > 0) return this.comboMove(uci, before, next);
			const { mistake } = drill;
			const judged = judgeMistake(mistake.moveEvals, uci, mistake.colour);
			if (!judged.right) return this.wrongTry(uci, before, next, first);
			if (first) this.attempt.best = judged.best;
			this.playOn(uci, next, true);
			this.playerMoves.push(uci);
			const score = mistake.moveEvals.find((m) => m.uci === uci);
			if (!score) throw new Error(`${uci} has no stored score`);
			return this.firstMoveFound(
				next,
				winChance(score, mistake.colour, otherColour(mistake.colour)),
			);
		}
		const { puzzle } = drill;
		const index = 2 * this.step + 1;
		const judged = judgePuzzleStep(puzzle, index, uci, before);
		if (judged === "wrong") return this.wrongTry(uci, before, next, first);
		this.playOn(uci, next, true);
		this.playerMoves.push(uci);
		// A right Try clears the Hint marks (`solve.hint`).
		this.marks = 0;
		if (puzzle.moves[index] !== uci) this.attempt.best = false;
		if (judged === "found") return this.puzzleFound(next);
		this.stage = { name: "busy" };
		this.clockPause();
		const reply = puzzle.moves[index + 1];
		this.later(() => {
			if (reply === undefined) return;
			const after = play(next, reply);
			if (after === null) throw new Error(`${reply} is not legal in ${next}`);
			this.playOn(reply, after, true);
			this.step += 1;
			// A new move to find, the first time it is reached, starts its own clock.
			if (this.step > this.reached) {
				this.reached = this.step;
				this.clock = { budget: CLOCK_MS, spent: 0, since: null };
			}
			this.stage = { name: "play" };
			this.clockRun();
			this.emit();
		}, PUZZLE_REPLY_MS);
		this.emit();
	}

	/** Puts a move on the board, in the Review's moves. */
	private playOn(uci: string, next: string, animate: boolean) {
		this.fen = next;
		this.lastMove = uci;
		this.animate = animate;
		this.boardMoves.push(uci);
	}

	/**
	 * `solve.wrong-try`, `combo.wrong-try`: the move shows for about one
	 * frame, then the board goes back to the position before it, with the
	 * moves found so far. The first wrong Try at the first move (or a puzzle
	 * step) makes the grade final, so the Answer is saved now.
	 */
	private wrongTry(uci: string, before: string, next: string, first: boolean) {
		if (first) {
			this.attempt.wrongTry = true;
			this.save();
		}
		const lastBefore = this.lastMove;
		this.fen = next;
		this.lastMove = uci;
		this.animate = false;
		this.status = { kind: "wrong", text: WRONG_TRY_MESSAGE };
		this.stage = { name: "busy", takeBack: true };
		this.takeBackTo = { fen: before, lastMove: lastBefore };
		this.later(() => this.takeBack(before, lastBefore), TAKE_BACK_MS);
		this.emit();
	}

	private takeBack(before: string, lastBefore: string | null) {
		this.takeBackTo = null;
		this.fen = before;
		this.lastMove = lastBefore;
		this.animate = false;
		this.stage = { name: "play" };
		this.clockRun();
		this.restartWait();
		this.emit();
	}

	/**
	 * The first move of a Mistake Drill is right. A Combination follows when
	 * the move Solved it (`combo.after-first-move`, US6.10); a play-out
	 * follows when the Missed Wins rule asks and the position is won
	 * (`focus-rule.missed-wins-playout`), after the Combination
	 * (`combo.playout-after`).
	 */
	private firstMoveFound(at: string, win: number) {
		this.marks = 0;
		const a = this.attempt;
		const firstSolved = !a.wrongTry && !a.shown && !a.timedOut;
		if (
			this.rule === "playout" &&
			firstSolved &&
			gameEnd(at) !== "checkmate" &&
			win >= this.input.winningLine
		)
			this.playoutWin = win;
		if (firstSolved && this.combo) return this.comboNext(at);
		this.solved(at);
	}

	/** The moves the Drill asks for are found: the play-out, or the end. */
	private solved(at: string) {
		if (this.combo) this.combo.ended = true;
		if (this.playoutWin !== null && gameEnd(at) === null)
			return this.startPlayout(at, this.playoutWin);
		this.finish();
	}

	/** A Puzzle Drill is found; the device engine judges a play-out's start. */
	private puzzleFound(at: string) {
		const a = this.attempt;
		const firstTry = !a.wrongTry && !a.shown && !a.timedOut;
		if (this.rule !== "playout" || !firstTry || gameEnd(at) === "checkmate")
			return this.finish();
		this.stage = { name: "busy" };
		this.emit();
		const epoch = this.epoch;
		this.engineCall((e) => e.evaluate(at, JUDGE_NODES)).then(
			(score) => {
				if (this.stale(epoch)) return;
				const w = winChance(score, this.colour, sideToMove(at));
				if (w >= this.input.winningLine) this.startPlayout(at, w);
				else this.finish();
			},
			(error) => this.engineFailed(error, epoch),
		);
	}

	/** Show answer, or the clock at zero, at the first move: the Drill ends not Solved. */
	private finishShown() {
		const { drill } = this;
		this.clearLater();
		if (drill.kind === "mistake") {
			// The engine's best move is played from the position on the board.
			const best = bestMoveScore(
				drill.mistake.moveEvals,
				drill.mistake.colour,
			).uci;
			const next = play(this.fen, best);
			if (next === null) throw new Error(`${best} is not legal in ${this.fen}`);
			this.playOn(best, next, true);
			this.playerMoves.push(best);
		} else {
			// The board goes at once to the solution's last position.
			const solution = drill.puzzle.moves.slice(1);
			const positions = linePositions(this.lineStart, solution);
			this.fen = positions.at(-1) ?? this.lineStart;
			this.lastMove = solution.at(-1) ?? null;
			this.animate = false;
			this.boardMoves = [...solution];
		}
		this.finish();
	}

	// ----- the Combination -----

	/** After a right Player move at `after`: the reply and the next move, or the end. */
	private comboNext(after: string) {
		const combo = this.combo;
		if (!combo || this.drill.kind !== "mistake") return;
		const pos = nextPosition(
			this.drill.mistake,
			this.playerMoves,
			this.boardMoves.filter((_, i) => i % 2 === 1),
		);
		if (pos === "end") return this.solved(after);
		if (pos.on === "line") return this.lineReply(after, pos);
		combo.offLine = true;
		combo.everOffLine = true;
		this.deviceStep(pos.after, pos.step);
	}

	/** On the stored line: the stored reply, after PUZZLE_REPLY_MS. */
	private lineReply(
		after: string,
		pos: Extract<ComboPosition, { on: "line" }>,
	) {
		this.stage = { name: "busy" };
		this.clockPause();
		this.emit();
		this.later(() => {
			this.playOn(pos.reply, play(after, pos.reply) ?? pos.fen, true);
			this.status = this.goodStatus();
			this.beginStep(pos.step, pos);
		}, PUZZLE_REPLY_MS);
	}

	/** Off the line: the device engine picks the reply and searches the next position. */
	private deviceStep(after: string, step: 2 | 3) {
		this.stage = { name: "thinking" };
		this.status = { kind: "thinking" };
		this.clockPause();
		this.emit();
		const epoch = this.epoch;
		this.engineCall((e) => deviceReply(e, after)).then(
			(reply) => {
				if (this.stale(epoch)) return;
				const reached = reply === null ? null : play(after, reply);
				if (reply === null || reached === null) return this.solved(after);
				this.playOn(reply, reached, true);
				if (gameEnd(reached) !== null) return this.solved(reached);
				this.status = this.goodStatus();
				this.beginStep(step, null);
			},
			(error) => this.comboFailed(error, epoch),
		);
	}

	/**
	 * A later move waits for the Player: a new clock share the first time
	 * it is reached (`combo.clock-whole`), the Rushed Moves wait before it
	 * (`combo.rushed-each-move`), and off the line the device engine's search
	 * of it (`combo.off-line`).
	 */
	private beginStep(
		step: 2 | 3,
		position: Extract<ComboPosition, { on: "line" }> | null,
	) {
		const combo = this.combo;
		if (!combo) return;
		combo.started = true;
		combo.position = position;
		combo.search = null;
		this.step = step - 1;
		this.marks = 0;
		if (this.step > this.reached) {
			this.reached = this.step;
			this.clock.budget += CLOCK_MS;
		}
		if (position) return this.toPlay();
		const fen = this.fen;
		combo.search = { fen, result: null };
		this.stage = { name: "thinking" };
		this.emit();
		const epoch = this.epoch;
		this.engineCall((e) => searchPosition(e, fen)).then(
			(result) => {
				if (this.stale(epoch) || combo.search?.fen !== fen) return;
				combo.search.result = result;
				if (this.stage.name === "thinking") {
					if (this.status?.kind === "thinking") this.status = null;
					this.toPlay();
				}
			},
			(error) => this.comboFailed(error, epoch),
		);
	}

	private toPlay() {
		this.stage = { name: "play" };
		this.clockRun();
		this.restartWait();
		this.emit();
	}

	/** One Try at a later move: on the line by the stored scores, off it by the device engine. */
	private comboMove(uci: string, before: string, next: string) {
		const combo = this.combo;
		if (!combo) return;
		const position = combo.position;
		if (position) {
			const judged = judgeComboMove(position, uci, this.colour);
			if (judged.right) return this.rightComboMove(uci, next);
			return this.wrongComboTry(uci, before, next, true);
		}
		const search = combo.search;
		const result = search?.result;
		const best = result?.best;
		if (!search || !result || !best) return;
		// The Try shows while the engine judges it; the clock stands still.
		const lastBefore = this.lastMove;
		this.fen = next;
		this.lastMove = uci;
		this.animate = true;
		this.stage = { name: "thinking" };
		this.status = { kind: "thinking" };
		this.clockPause();
		this.emit();
		const epoch = this.epoch;
		this.engineCall((e) =>
			judgeDeviceMove(e, search.fen, { best, score: result.score }, uci),
		).then(
			(judged) => {
				if (this.stale(epoch)) return;
				this.fen = before;
				this.lastMove = lastBefore;
				if (judged.right) return this.rightComboMove(uci, next);
				this.wrongComboTry(uci, before, next, false);
			},
			(error) => {
				if (this.stale(epoch)) return;
				// The Try was not judged: the Combination ends at the last right move.
				this.fen = before;
				this.lastMove = lastBefore;
				this.comboFailed(error, epoch);
			},
		);
	}

	private rightComboMove(uci: string, next: string) {
		const combo = this.combo;
		if (!combo) return;
		const move = this.step + 1;
		if (!combo.outcomes.has(move)) combo.outcomes.set(move, "right");
		this.marks = 0;
		this.status = null;
		this.playOn(uci, next, true);
		this.playerMoves.push(uci);
		this.clockPause();
		this.comboNext(next);
	}

	/** `combo.wrong-try`: taken back with the moves found so far kept. */
	private wrongComboTry(
		uci: string,
		before: string,
		next: string,
		showFrame: boolean,
	) {
		this.slip("wrong");
		const lastBefore = this.lastMove;
		this.status = { kind: "wrong", text: WRONG_TRY_MESSAGE };
		if (!showFrame) {
			// The Try was on the board while the engine judged it.
			this.fen = before;
			this.takeBack(before, lastBefore);
			return;
		}
		this.fen = next;
		this.lastMove = uci;
		this.animate = false;
		this.stage = { name: "busy", takeBack: true };
		this.takeBackTo = { fen: before, lastMove: lastBefore };
		this.later(() => this.takeBack(before, lastBefore), TAKE_BACK_MS);
		this.emit();
	}

	/**
	 * The first outcome at this later move (`combo.grade`). A wrong first
	 * Try, Show answer or the clock after a Hint at the same move still
	 * counts, since the Hint was no Try. Such a slip leaves the Drill not
	 * Solved, which makes the grade final when no play-out can follow
	 * (`answer.when-final`); a Hint keeps it Solved, so the Answer waits.
	 */
	private slip(kind: ComboSlip) {
		const combo = this.combo;
		if (!combo) return;
		const move = this.step + 1;
		const had = combo.outcomes.get(move);
		if (had !== undefined && !(had === "hint" && kind !== "hint")) return;
		combo.outcomes.set(move, kind);
		if (kind !== "hint" && this.playoutWin === null) this.save();
	}

	/** "Bg6 works. White replied b4.": the last two half-moves in SAN. */
	private goodStatus(): Status {
		const sans = uciToSan(this.lineStart, this.boardMoves);
		return { kind: "good", move: sans.at(-2) ?? "", reply: sans.at(-1) ?? "" };
	}

	/** The move Hint and Show answer point at, at a later move. */
	private comboBest(): string | null {
		const combo = this.combo;
		if (!combo) return null;
		if (combo.position)
			return bestMoveScore(combo.position.moveEvals, this.colour).uci;
		return combo.search?.result?.best ?? null;
	}

	/** `answer.combination`, once the Combination went past its first move. */
	private comboAttempt(): ComboAttempt | null {
		const combo = this.combo;
		if (!combo?.started || this.drill.kind !== "mistake") return null;
		// slipAt is the first later move with a slip; slip is the first one
		// that leaves the Drill not Solved, else "hint" (`combo.grade`).
		let slipAt: 2 | 3 | null = null;
		let slip: ComboSlip | null = null;
		for (const move of [2, 3] as const) {
			const outcome = combo.outcomes.get(move);
			if (outcome === undefined || outcome === "right") continue;
			slipAt ??= move;
			if (slip === null || slip === "hint") slip = outcome;
		}
		const reached = this.reached + 1;
		const expected = combo.everOffLine
			? COMBO_MAX_MOVES
			: comboAsked(this.drill.mistake);
		const asked = Math.min(
			COMBO_MAX_MOVES,
			Math.max(2, combo.ended ? reached : Math.max(reached, expected)),
		) as 2 | 3;
		return { asked, slipAt, slip, offLine: combo.everOffLine };
	}

	/** `combo.off-line`: the engine cannot start or failed; the Combination ends here. */
	private comboFailed(error: unknown, epoch: number) {
		if (this.stale(epoch)) return;
		console.error("drill player: the device engine failed", error);
		if (this.combo) this.combo.ended = true;
		this.finish("combo");
	}

	// ----- the Missed Wins play-out -----

	private startPlayout(at: string, startWin: number) {
		this.startWin = startWin;
		this.engineReply(at);
	}

	private engineReply(at: string) {
		this.stage = { name: "playout", turn: "engine" };
		this.emit();
		const epoch = this.epoch;
		this.engineCall((e) => e.bestMove(at, REPLY_MOVETIME_MS)).then(
			(move) => {
				if (this.stale(epoch) || this.answer) return;
				const next = move === null ? null : play(at, move);
				if (move === null || next === null) return this.endPlayout(false);
				this.playOn(move, next, true);
				if (gameEnd(next) !== null) return this.endPlayout(false);
				this.stage = { name: "playout", turn: "player" };
				this.emit();
			},
			(error) => this.engineFailed(error, epoch),
		);
	}

	private playoutMove(uci: string, next: string) {
		this.playoutMoves.push(uci);
		this.playOn(uci, next, true);
		const ended = gameEnd(next);
		if (ended === "draw") return this.endPlayout(false);
		const judge = (win: number) => {
			this.winChances.push(win);
			const verdict = playoutVerdict(this.winChances);
			if (verdict === "continue") this.engineReply(next);
			else this.endPlayout(verdict === "solved");
		};
		if (ended === "checkmate") return judge(100);
		this.stage = { name: "playout", turn: "engine" };
		this.emit();
		const epoch = this.epoch;
		this.engineCall((e) => e.evaluate(next, JUDGE_NODES)).then(
			(score) => {
				if (this.stale(epoch) || this.answer) return;
				judge(winChance(score, this.colour, sideToMove(next)));
			},
			(error) => this.engineFailed(error, epoch),
		);
	}

	private endPlayout(reached: boolean, engineFailed?: "during") {
		this.attempt.playout = reached ? "reached" : "failed";
		this.finish(engineFailed, true);
	}

	/**
	 * The engine runs only after a Solving move. If it fails before the
	 * Player's first play-out move, the Drill is graded on what was found
	 * alone; once the Player has played on, the play-out is Not solved.
	 */
	private engineFailed(error: unknown, epoch: number) {
		if (this.stale(epoch)) return;
		console.error("drill player: the device engine failed", error);
		if (this.playoutMoves.length > 0) return this.endPlayout(false, "during");
		this.finish("before");
	}

	// ----- the end and the Review -----

	/**
	 * The Drill ends: the Answer is saved if it was not yet, and the Review
	 * opens at the final position (`review.at-end`); nothing moves by itself.
	 */
	private finish(engineFailed?: DrillEnd["engineFailed"], playout?: boolean) {
		if (this.end) return;
		this.epoch += 1;
		this.clearLater();
		this.clockPause();
		const answer = this.save(playout);
		const final = this.fen;
		const { continuation, pending } = this.continuationOf(final);
		const a = this.attempt;
		const firstRight = !a.wrongTry && !a.shown && !a.timedOut;
		this.end = {
			answer,
			line: {
				start: this.lineStart,
				moves: [...this.boardMoves],
				drillLength: this.boardMoves.length,
				continuation: pending ? "pending" : continuation,
			},
			pending,
			engineFailed,
			bestNamed:
				this.drill.kind === "mistake" && firstRight && !a.best
					? bestMoveScore(this.drill.mistake.moveEvals, this.colour).uci
					: null,
		};
		this.stage = { name: "review" };
		this.status = null;
		this.marks = 0;
		this.emit();
		if (!pending) return;
		this.engineCall((e) => deviceContinuation(e, final)).then(
			(line) => this.continuationArrived(line),
			(error: unknown) => {
				// The Review works without it: Forward stops at the last move.
				console.warn(
					"drill player: no continuation from the device engine",
					error,
				);
				this.continuationArrived([]);
			},
		);
	}

	/**
	 * `review.continuation`: the stored line when the final position is on
	 * it, else the device engine's line, filled in when it arrives. Puzzles
	 * have none.
	 */
	private continuationOf(final: string): {
		continuation: string[] | null;
		pending: boolean;
	} {
		if (this.drill.kind !== "mistake")
			return { continuation: null, pending: false };
		if (this.playoutMoves.length === 0 && this.boardMoves.length > 0) {
			const stored = storedContinuation(this.drill.mistake, this.boardMoves);
			if (stored !== null) return { continuation: stored, pending: false };
		}
		if (gameEnd(final) !== null) return { continuation: [], pending: false };
		return { continuation: [], pending: true };
	}

	private continuationArrived(line: string[]) {
		if (!this.alive || !this.end) return;
		this.end = {
			...this.end,
			pending: false,
			line: { ...this.end.line, continuation: line },
		};
		this.emit();
	}

	/** Saves this showing's Answer once (`answer.one-per-showing`); later calls write nothing. */
	private save(playout?: boolean): AnswerPayload {
		if (this.answer) return this.answer;
		this.answer = this.buildAnswer(playout);
		this.input.onAnswer(this.answer);
		return this.answer;
	}

	/**
	 * `answer.records`: `ms` is the time to the first Try; the grade comes
	 * from the whole attempt (`schedule.grades-tries`, `combo.grade`).
	 */
	private buildAnswer(playout?: boolean): AnswerPayload {
		const combo = this.comboAttempt();
		const attempt: Attempt = combo ? { ...this.attempt, combo } : this.attempt;
		const { solved, grade } = gradeDrill(attempt);
		const answer: AnswerPayload = {
			drillId: this.drill.id,
			moves: [...this.firstTries],
			ms: (this.firstMoveAt ?? Date.now()) - this.shownAt,
			solved,
			grade,
			rule: this.rule,
			...attemptFields(attempt),
		};
		if (combo) answer.combo = combo;
		if (playout)
			answer.playout = {
				moves: [...this.playoutMoves],
				peakWin: Math.max(this.startWin, ...this.winChances),
			};
		return answer;
	}

	// ----- the Focus rules' timers -----

	private introDone() {
		this.shownAt = Date.now();
		this.waitUntil = this.shownAt + RUSHED_WAIT_MS;
		this.fen = this.lineStart;
		this.lastMove = this.introMove;
		this.animate = true;
		this.stage = { name: "play" };
		this.clockRun();
		this.emit();
	}

	private restartWait() {
		this.waitUntil = Date.now() + RUSHED_WAIT_MS;
	}

	private waitUntilLeft(): number {
		return this.rule === "rushed_wait" ? this.waitUntil - Date.now() : 0;
	}

	private clockRun() {
		if (this.rule !== "clock" || this.clock.since !== null) return;
		this.clock.since = Date.now();
	}

	private clockPause() {
		if (this.clock.since === null) return;
		this.clock.spent += Date.now() - this.clock.since;
		this.clock.since = null;
	}

	private clockLeft(now: number): number {
		const { budget, spent, since } = this.clock;
		return budget - spent - (since === null ? 0 : now - since);
	}

	/**
	 * Clock zero (`focus-rule.time-trouble-clock`, `combo.clock-whole`): at
	 * the first move the Drill ends not Solved, as after Show answer; at a
	 * later move it ends, graded Hard.
	 */
	private clockOut() {
		// A wrong Try still on the board goes back first.
		if (this.takeBackTo) {
			this.fen = this.takeBackTo.fen;
			this.lastMove = this.takeBackTo.lastMove;
			this.takeBackTo = null;
		}
		if (this.drill.kind === "mistake" && this.step > 0) {
			this.slip("clock");
			if (this.combo) this.combo.ended = true;
			return this.finish();
		}
		this.attempt.timedOut = true;
		this.finishShown();
	}

	private ensureTicker() {
		const clockOn =
			this.rule === "clock" &&
			this.clock.since !== null &&
			this.stage.name !== "review";
		const waiting =
			this.rule === "rushed_wait" &&
			this.stage.name === "play" &&
			this.waitUntil > this.now;
		if (this.alive && (clockOn || waiting)) {
			this.ticker ??= setInterval(() => this.tick(), TICK_MS);
		} else this.stopTicker();
	}

	private tick() {
		if (!this.alive) return this.stopTicker();
		const clockOn = this.rule === "clock" && this.clock.since !== null;
		if (clockOn && this.clockLeft(Date.now()) <= 0) {
			this.clockPause();
			this.clock.spent = this.clock.budget;
			this.clockOut();
			return;
		}
		this.emit();
	}

	private stopTicker() {
		if (this.ticker !== null) clearInterval(this.ticker);
		this.ticker = null;
	}

	// ----- plumbing -----

	private engineCall<T>(fn: (engine: Engine) => Promise<T>): Promise<T> {
		return Promise.resolve().then(() => fn(this.input.engine()));
	}

	private stale(epoch: number): boolean {
		return !this.alive || epoch !== this.epoch;
	}

	private later(fn: () => void, ms: number) {
		const timer = setTimeout(() => {
			this.timers.delete(timer);
			if (this.alive) fn();
		}, ms);
		this.timers.add(timer);
	}

	private clearLater() {
		for (const timer of this.timers) clearTimeout(timer);
		this.timers.clear();
	}

	private emit() {
		this.now = Date.now();
		this.snap = this.build();
		this.ensureTicker();
		for (const listener of this.listeners) listener();
	}

	private build(): DrillSnapshot {
		const stage = this.stage;
		const playing = stage.name === "play";
		const waitLeft =
			this.rule === "rushed_wait" && playing
				? Math.max(0, this.waitUntil - this.now)
				: 0;
		const clockShown =
			this.rule === "clock" &&
			stage.name !== "intro" &&
			stage.name !== "review" &&
			stage.name !== "playout";
		const combo = this.combo;
		const searching = stage.name === "thinking";
		const hintUci = this.marks > 0 ? this.hintUci() : null;
		const a = this.attempt;
		const comboOn =
			combo !== null &&
			!a.wrongTry &&
			!a.shown &&
			!a.timedOut &&
			stage.name !== "review";
		return {
			stage,
			fen: this.fen,
			lastMove: this.lastMove,
			animate: this.animate,
			step: this.step,
			movesToFind:
				this.drill.kind === "puzzle"
					? this.drill.puzzle.moves.length > 2
						? this.drill.puzzle.moves.length / 2
						: null
					: comboOn && this.drill.kind === "mistake"
						? combo?.everOffLine || combo?.offLine
							? COMBO_MAX_MOVES
							: Math.max(comboAsked(this.drill.mistake), this.step + 1)
						: null,
			marks: this.marks,
			hint: hintUci
				? { from: hintUci.slice(0, 2), to: hintUci.slice(2, 4) }
				: null,
			status: this.status,
			waitLeft,
			clockLeft: clockShown ? this.clockLeft(this.now) : null,
			canMove:
				(playing && waitLeft <= 0) ||
				(stage.name === "playout" && stage.turn === "player"),
			canHint: playing && this.hintUci() !== null,
			canReset: playing || (searching && combo !== null),
			canShow:
				playing &&
				(this.drill.kind === "puzzle" ||
					this.step === 0 ||
					this.comboBest() !== null),
			playout:
				this.playoutMoves.length > 0 || stage.name === "playout"
					? {
							moves: [...this.playoutMoves],
							win: this.winChances.at(-1) ?? this.startWin,
						}
					: null,
			moves: [...this.boardMoves],
			end: this.end,
		};
	}

	/** The move a Hint points at now. */
	private hintUci(): string | null {
		const { drill } = this;
		if (drill.kind === "mistake") {
			if (this.step > 0) return this.comboBest();
			return bestMoveScore(drill.mistake.moveEvals, drill.mistake.colour).uci;
		}
		const move = hintMove({ kind: "puzzle", puzzle: drill.puzzle }, this.step);
		return move.from + move.to;
	}
}

/** Where the Player starts. `introMove` is a puzzle's first move, the opponent's. */
function startOf(drill: PlayableDrill): {
	colour: Colour;
	startFen: string;
	lineStart: string;
	introMove: string | null;
} {
	if (drill.kind === "mistake")
		return {
			colour: drill.mistake.colour,
			startFen: drill.mistake.fen,
			lineStart: drill.mistake.fen,
			introMove: null,
		};
	const { puzzle } = drill;
	const first = puzzle.moves[0];
	if (first === undefined) throw new Error(`puzzle ${puzzle.id} has no moves`);
	const lineStart = play(puzzle.fen, first);
	if (lineStart === null)
		throw new Error(`puzzle ${puzzle.id}: ${first} is not legal`);
	return {
		colour: otherColour(sideToMove(puzzle.fen)),
		startFen: puzzle.fen,
		lineStart,
		introMove: first,
	};
}
