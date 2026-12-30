/**
 * The on-device engine for Missed Wins play-outs (plan 002, "Focus play
 * rules"; research R2): Stockfish lite in a Web Worker, spoken to over UCI.
 * Searches run one at a time in the order they were asked.
 */
import type { Score } from "#/domain/types";
import { ENGINE_URL } from "./asset";
import { fenSideToMove, parseUciLine, toWhiteScore } from "./uci";

/** The engine replies in a play-out after this long. */
export const REPLY_MOVETIME_MS = 300;
/** A play-out move is judged by a search of this many nodes. */
export const JUDGE_NODES = 100_000;

export interface Engine {
	/** The engine's move in `fen`, or null when the side to move has none. */
	bestMove(fen: string, movetimeMs: number): Promise<string | null>;
	/** The score of `fen` from White's side, as 001 stores scores. */
	evaluate(fen: string, nodes: number): Promise<Score>;
	/**
	 * A search of `fen` to `nodes`: the best move (null when the side to move
	 * has none), the score from White's side and the line, which starts with
	 * `move` (`combo.off-line`, `review.continuation`).
	 */
	analyse(
		fen: string,
		nodes: number,
	): Promise<{ move: string | null; score: Score; pv: string[] }>;
	dispose(): void;
}

/** What the wrapper needs of a Worker, so a test can stand in for it. */
export interface WorkerLike {
	postMessage(message: string): void;
	onmessage: ((event: { data: unknown }) => void) | null;
	onerror: ((event: unknown) => void) | null;
	terminate(): void;
}

/** What a finished search printed: the move, and the last main-line score and line. */
interface SearchResult {
	move: string | null;
	score: Score | null;
	pv: string[];
}

interface Search {
	fen: string;
	go: string;
	resolve: (result: SearchResult) => void;
	reject: (error: Error) => void;
}

export function createUciEngine(worker: WorkerLike): Engine {
	let ready = false;
	let failed: Error | null = null;
	let current: Search | null = null;
	let lastScore: Score | null = null;
	let lastPv: string[] = [];
	const queue: Search[] = [];

	function start() {
		if (!ready || current || queue.length === 0) return;
		current = queue.shift() ?? null;
		if (!current) return;
		lastScore = null;
		lastPv = [];
		worker.postMessage(`position fen ${current.fen}`);
		worker.postMessage(current.go);
	}

	function fail(error: Error) {
		failed = error;
		for (const search of [...(current ? [current] : []), ...queue])
			search.reject(error);
		current = null;
		queue.length = 0;
	}

	worker.onmessage = (event) => {
		if (typeof event.data !== "string") return;
		for (const text of event.data.split("\n")) {
			const line = parseUciLine(text);
			if (line.kind === "uciok") worker.postMessage("isready");
			else if (line.kind === "readyok") {
				ready = true;
				start();
			} else if (line.kind === "info") {
				lastScore = line.score;
				lastPv = line.pv;
			} else if (line.kind === "bestmove" && current) {
				const done = current;
				current = null;
				done.resolve({ move: line.move, score: lastScore, pv: lastPv });
				start();
			}
		}
	};
	worker.onerror = () => fail(new Error("the engine failed to load or run"));
	worker.postMessage("uci");

	function search(fen: string, go: string) {
		return new Promise<SearchResult>((resolve, reject) => {
			if (failed) return reject(failed);
			queue.push({ fen, go, resolve, reject });
			start();
		});
	}

	return {
		async bestMove(fen, movetimeMs) {
			const { move } = await search(fen, `go movetime ${movetimeMs}`);
			return move;
		},
		async evaluate(fen, nodes) {
			const { score } = await search(fen, `go nodes ${nodes}`);
			// A position with no legal move: Stockfish prints `score mate 0`
			// for a mate and `score cp 0` for a stalemate before `bestmove (none)`.
			if (!score) throw new Error(`the engine gave no score for ${fen}`);
			return toWhiteScore(score, fenSideToMove(fen));
		},
		async analyse(fen, nodes) {
			const { move, score, pv } = await search(fen, `go nodes ${nodes}`);
			if (!score) throw new Error(`the engine gave no score for ${fen}`);
			// The line starts with the move the engine played; a last info line
			// from an earlier depth can name another, so trust bestmove.
			const line = move === null ? [] : pv[0] === move ? pv : [move];
			return { move, score: toWhiteScore(score, fenSideToMove(fen)), pv: line };
		},
		dispose() {
			fail(new Error("the engine was stopped"));
			worker.terminate();
		},
	};
}

/** Stockfish lite from `public/engine/`, in a Web Worker. */
export function createWorkerEngine(): Engine {
	return createUciEngine(new Worker(ENGINE_URL) as unknown as WorkerLike);
}
