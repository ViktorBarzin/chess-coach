import { describe, expect, test } from "bun:test";
import { createUciEngine, type WorkerLike } from "./engine";
import { parseUciLine, toWhiteScore } from "./uci";

/** A Worker that records what it is sent; the test prints the engine's lines. */
function fakeWorker() {
	const sent: string[] = [];
	const worker: WorkerLike & { sent: string[]; print(text: string): void } = {
		sent,
		onmessage: null,
		onerror: null,
		postMessage(message) {
			sent.push(message);
		},
		terminate() {},
		print(text) {
			worker.onmessage?.({ data: text });
		},
	};
	return worker;
}

const BLACK_TO_MOVE = "6k1/5ppp/8/8/8/8/5PPP/3R2K1 b - - 0 1";
const WHITE_TO_MOVE = "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1";

describe("parseUciLine", () => {
	test("reads a centipawn score and its line", () => {
		expect(
			parseUciLine(
				"info depth 12 seldepth 18 multipv 1 score cp 134 nodes 100512 nps 900000 pv e2e4 e7e5 g1f3",
			),
		).toEqual({
			kind: "info",
			score: { cp: 134, mate: null },
			pv: ["e2e4", "e7e5", "g1f3"],
		});
	});

	test("reads a mate score, including mate 0 for a mated side", () => {
		expect(parseUciLine("info depth 3 score mate -2 pv h7h6")).toMatchObject({
			score: { cp: null, mate: -2 },
		});
		expect(parseUciLine("info depth 0 score mate 0")).toMatchObject({
			score: { cp: null, mate: 0 },
		});
	});

	test("skips bounds, second lines and score-less info", () => {
		expect(parseUciLine("info depth 9 score cp 40 lowerbound").kind).toBe(
			"other",
		);
		expect(
			parseUciLine("info depth 9 multipv 2 score cp 10 pv a2a3").kind,
		).toBe("other");
		expect(parseUciLine("info string NNUE evaluation enabled").kind).toBe(
			"other",
		);
	});

	test("reads bestmove, and (none) as no move", () => {
		expect(parseUciLine("bestmove e2e4 ponder e7e5")).toEqual({
			kind: "bestmove",
			move: "e2e4",
		});
		expect(parseUciLine("bestmove (none)")).toEqual({
			kind: "bestmove",
			move: null,
		});
	});

	test("turns a side-to-move score into White's", () => {
		expect(toWhiteScore({ cp: 50, mate: null }, "black")).toEqual({
			cp: -50,
			mate: null,
		});
		expect(toWhiteScore({ cp: null, mate: 3 }, "white")).toEqual({
			cp: null,
			mate: 3,
		});
	});
});

describe("createUciEngine", () => {
	test("waits for uciok and readyok before the first search", async () => {
		const worker = fakeWorker();
		const engine = createUciEngine(worker);
		const move = engine.bestMove(WHITE_TO_MOVE, 300);
		expect(worker.sent).toEqual(["uci"]);
		worker.print("id name Stockfish 17\nuciok");
		expect(worker.sent).toEqual(["uci", "isready"]);
		worker.print("readyok");
		expect(worker.sent).toEqual([
			"uci",
			"isready",
			`position fen ${WHITE_TO_MOVE}`,
			"go movetime 300",
		]);
		worker.print(
			"info depth 5 score cp 900 pv d1d8\nbestmove d1d8 ponder g8f8",
		);
		expect(await move).toBe("d1d8");
	});

	test("evaluate searches by nodes and gives the score from White's side", async () => {
		const worker = fakeWorker();
		const engine = createUciEngine(worker);
		worker.print("uciok");
		worker.print("readyok");
		const score = engine.evaluate(BLACK_TO_MOVE, 100_000);
		expect(worker.sent.at(-1)).toBe("go nodes 100000");
		worker.print(
			"info depth 10 score cp -800 pv g8f8\ninfo depth 11 score cp -950 pv h7h6",
		);
		worker.print("bestmove h7h6");
		expect(await score).toEqual({ cp: 950, mate: null });
	});

	test("runs searches one at a time, in order", async () => {
		const worker = fakeWorker();
		const engine = createUciEngine(worker);
		worker.print("uciok");
		worker.print("readyok");
		const first = engine.bestMove(WHITE_TO_MOVE, 300);
		const second = engine.evaluate(WHITE_TO_MOVE, 100_000);
		expect(worker.sent.filter((m) => m.startsWith("go"))).toEqual([
			"go movetime 300",
		]);
		worker.print("info depth 1 score cp 10 pv d1d8\nbestmove d1d8");
		expect(await first).toBe("d1d8");
		expect(worker.sent.at(-1)).toBe("go nodes 100000");
		worker.print("info depth 1 score mate 1 pv d1d8\nbestmove d1d8");
		expect(await second).toEqual({ cp: null, mate: 1 });
	});

	test("002 US6.3 combo.off-line: analyse searches by nodes and gives the move, White's score and the line", async () => {
		const worker = fakeWorker();
		const engine = createUciEngine(worker);
		worker.print("uciok");
		worker.print("readyok");
		const result = engine.analyse(BLACK_TO_MOVE, 100_000);
		expect(worker.sent.slice(-2)).toEqual([
			`position fen ${BLACK_TO_MOVE}`,
			"go nodes 100000",
		]);
		worker.print(
			"info depth 9 score cp -700 pv g8f8 d1d8\ninfo depth 10 score cp -900 upperbound pv h7h6\ninfo depth 10 score cp -950 pv h7h6 d1d8 g8h7",
		);
		worker.print("bestmove h7h6 ponder d1d8");
		expect(await result).toEqual({
			move: "h7h6",
			score: { cp: 950, mate: null },
			pv: ["h7h6", "d1d8", "g8h7"],
		});
	});

	test("002 US7.3 review.continuation: analyse of a mated side gives no move and an empty line; a stale line is cut to the move", async () => {
		const worker = fakeWorker();
		const engine = createUciEngine(worker);
		worker.print("uciok");
		worker.print("readyok");
		const mated = engine.analyse(WHITE_TO_MOVE, 100_000);
		worker.print("info depth 0 score mate 0\nbestmove (none)");
		expect(await mated).toEqual({
			move: null,
			score: { cp: null, mate: 0 },
			pv: [],
		});
		const stale = engine.analyse(WHITE_TO_MOVE, 100_000);
		worker.print("info depth 3 score cp 30 pv h2h3 g8f8\nbestmove d1d8");
		expect(await stale).toEqual({
			move: "d1d8",
			score: { cp: 30, mate: null },
			pv: ["d1d8"],
		});
	});

	test("a Worker error rejects the searches waiting on it", async () => {
		const worker = fakeWorker();
		const engine = createUciEngine(worker);
		const move = engine.bestMove(WHITE_TO_MOVE, 300);
		worker.onerror?.(new Event("error"));
		await expect(move).rejects.toThrow("the engine failed");
		await expect(engine.bestMove(WHITE_TO_MOVE, 300)).rejects.toThrow();
	});
});
