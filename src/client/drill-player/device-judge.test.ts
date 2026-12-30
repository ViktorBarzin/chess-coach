import { describe, expect, test } from "bun:test";
import { Chess } from "chess.js";
import type { Score } from "#/domain/types";
import { type Engine, JUDGE_NODES } from "../engine/engine";
import {
	deviceContinuation,
	deviceReply,
	judgeDeviceMove,
	searchPosition,
} from "./device-judge";

/** White to move, off the stored line after Bc4 Nf6 (1.e4 e5 first). */
const FEN = "rnbqkb1r/pppp1ppp/5n2/4p3/2B1P3/8/PPPP1PPP/RNBQK1NR w KQkq - 2 3";

const K = 0.00368208;
/** The White-side cp whose win chance for White is `w` points. */
function cpFor(w: number): number {
	return -Math.log(2 / (1 + (w - 50) / 50) - 1) / K;
}

function after(fen: string, uci: string): string {
	const chess = new Chess(fen);
	chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4) });
	return chess.fen();
}

/** An Engine whose answers are scripted per position; records every search. */
function fakeEngine(script: {
	scores?: Record<string, Score>;
	lines?: Record<string, { move: string | null; score: Score; pv: string[] }>;
}) {
	const asked: { kind: string; fen: string; nodes: number }[] = [];
	const engine: Engine = {
		async bestMove() {
			throw new Error("bestMove is not scripted");
		},
		async evaluate(fen, nodes) {
			asked.push({ kind: "evaluate", fen, nodes });
			const score = script.scores?.[fen];
			if (!score) throw new Error(`no score for ${fen}`);
			return score;
		},
		async analyse(fen, nodes) {
			asked.push({ kind: "analyse", fen, nodes });
			const line = script.lines?.[fen];
			if (!line) throw new Error(`no line for ${fen}`);
			return line;
		},
		dispose() {},
	};
	return { engine, asked };
}

const at = (w: number): Score => ({
	cp: Math.round(cpFor(w) * 1000) / 1000,
	mate: null,
});

/** The search of FEN: g1f3 is best at 60 points for White. */
const BEST = { best: "g1f3", score: at(60) };

describe("device judging", () => {
	test("002 US6.3 combo.off-line: searchPosition gives the best move, line and score of a JUDGE_NODES search", async () => {
		const { engine, asked } = fakeEngine({
			lines: {
				[FEN]: {
					move: "g1f3",
					score: { cp: 40, mate: null },
					pv: ["g1f3", "b8c6"],
				},
			},
		});
		expect(await searchPosition(engine, FEN)).toEqual({
			best: "g1f3",
			pv: ["g1f3", "b8c6"],
			score: { cp: 40, mate: null },
		});
		expect(asked).toEqual([{ kind: "analyse", fen: FEN, nodes: JUDGE_NODES }]);
	});

	test("002 US6.3 combo.within-5-points: off the line a move at most 5 points below the engine's best is right", async () => {
		const { engine, asked } = fakeEngine({
			scores: {
				[after(FEN, "d2d4")]: at(55),
				[after(FEN, "b1c3")]: at(54.9),
			},
		});
		expect(await judgeDeviceMove(engine, FEN, BEST, "d2d4")).toEqual({
			right: true,
			best: false,
		});
		expect(await judgeDeviceMove(engine, FEN, BEST, "b1c3")).toEqual({
			right: false,
			best: false,
		});
		// One search per Try: the position after it; the best move's score is the search's.
		expect(asked).toEqual([
			{ kind: "evaluate", fen: after(FEN, "d2d4"), nodes: JUDGE_NODES },
			{ kind: "evaluate", fen: after(FEN, "b1c3"), nodes: JUDGE_NODES },
		]);
	});

	test("002 US6.3 combo.within-5-points: the engine's best move is right and best with no search", async () => {
		const { engine, asked } = fakeEngine({});
		expect(await judgeDeviceMove(engine, FEN, BEST, "g1f3")).toEqual({
			right: true,
			best: true,
		});
		// Castling given as king onto rook is the castling move.
		const castle =
			"rnbqk2r/pppp1ppp/5n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4";
		expect(
			await judgeDeviceMove(
				engine,
				castle,
				{ best: "e1g1", score: at(55) },
				"e1h1",
			),
		).toEqual({
			right: true,
			best: true,
		});
		expect(asked).toEqual([]);
	});

	test("002 US6.3 combo.off-line: the reply is the best move of a JUDGE_NODES search; none when the game is over", async () => {
		const mated = "4Q1k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 2";
		const { engine } = fakeEngine({
			lines: {
				[FEN]: { move: "g1f3", score: { cp: 40, mate: null }, pv: ["g1f3"] },
				[mated]: { move: null, score: { cp: null, mate: 0 }, pv: [] },
			},
		});
		expect(await deviceReply(engine, FEN)).toBe("g1f3");
		expect(await deviceReply(engine, mated)).toBe(null);
	});

	test("002 US7.3 review.continuation: the device line is cut to 8 half-moves", async () => {
		const pv = [
			"g1f3",
			"b8c6",
			"d2d3",
			"f8c5",
			"e1g1",
			"e8g8",
			"c2c3",
			"d7d6",
			"b2b4",
			"c5b6",
		];
		const { engine } = fakeEngine({
			lines: { [FEN]: { move: "g1f3", score: { cp: 40, mate: null }, pv } },
		});
		expect(await deviceContinuation(engine, FEN)).toEqual(pv.slice(0, 8));
	});

	test("002 US6.3 combo.off-line: a failing engine rejects, so the caller ends the Combination", async () => {
		const broken: Engine = {
			bestMove: () => Promise.reject(new Error("the engine failed")),
			evaluate: () => Promise.reject(new Error("the engine failed")),
			analyse: () => Promise.reject(new Error("the engine failed")),
			dispose() {},
		};
		await expect(searchPosition(broken, FEN)).rejects.toThrow("failed");
		await expect(judgeDeviceMove(broken, FEN, BEST, "d2d4")).rejects.toThrow(
			"failed",
		);
	});
});
