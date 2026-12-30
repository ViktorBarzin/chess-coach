/**
 * Hand-built Mistake Drills with Combination checks (plan 002,
 * "Combination"). The moves are legal; the scores are made up so each test
 * knows which moves are right: within 5 points of the best is right.
 */
import { Chess } from "chess.js";
import type { MistakeDrillView } from "#/lib/views";
import type { MoveScore } from "../training-types";

export const cp = (uci: string, value: number): MoveScore => ({
	uci,
	cp: value,
	mate: null,
});
export const mate = (uci: string, value: number): MoveScore => ({
	uci,
	cp: null,
	mate: value,
});

/** The position after `moves`, played from `fen`. */
export function after(fen: string, ...moves: string[]): string {
	const chess = new Chess(fen);
	for (const uci of moves)
		chess.move({
			from: uci.slice(0, 2),
			to: uci.slice(2, 4),
			promotion: uci.slice(4) || undefined,
		});
	return chess.fen();
}

/** 1.e4 e5, White to move. */
const OPEN_GAME =
	"rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";

/**
 * A 3-move line: Nf3 Nc6 Bb5 a6 Ba4, then Nf6 O-O. At each move one other
 * move is right but not the line's (Bc4, Bc4, Bxc6), and one is wrong
 * (a3, Ng5, Bc4).
 */
export const THREE_MOVES: MistakeDrillView = {
	id: "m:g3:3",
	gameId: "g3",
	ply: 3,
	url: "https://www.chess.com/game/live/3",
	endTime: "2026-12-20T10:00:00.000Z",
	colour: "white",
	fen: OPEN_GAME,
	played: "a2a3",
	best: "g1f3",
	pv: ["g1f3", "b8c6", "f1b5", "a7a6", "b5a4", "g8f6"],
	moveEvals: [
		cp("a2a3", -300),
		cp("d2d4", 30),
		cp("f1b5", 36),
		cp("f1c4", 35),
		cp("g1f3", 40),
	],
	winBefore: 54,
	phase: "opening",
	area: "opening",
	tags: [],
	combination: {
		length: 3,
		steps: [
			{
				step: 2,
				reply: "b8c6",
				fen: after(OPEN_GAME, "g1f3", "b8c6"),
				lineMove: "f1b5",
				moveEvals: [
					cp("d2d4", 40),
					cp("f1b5", 45),
					cp("f1c4", 42),
					cp("f3g5", -300),
				],
			},
			{
				step: 3,
				reply: "a7a6",
				fen: after(OPEN_GAME, "g1f3", "b8c6", "f1b5", "a7a6"),
				lineMove: "b5a4",
				moveEvals: [
					cp("b5a4", 50),
					cp("b5c4", -400),
					cp("b5c6", 46),
					cp("b5e2", 30),
				],
			},
		],
		tailPv: ["g8f6", "e1g1"],
	},
};

/** THREE_MOVES before its Combination checks exist (`combo.checks-pending`). */
export const NO_CHECKS: MistakeDrillView = {
	...THREE_MOVES,
	combination: undefined,
};

const BACK_RANK = "3r2k1/5ppp/8/8/8/4R3/4QPPP/6K1 w - - 0 1";

/** A line that ends in mate at the Player's 2nd move: Re8+ Rxe8 Qxe8#. */
export const MATE_AT_TWO: MistakeDrillView = {
	id: "m:g4:41",
	gameId: "g4",
	ply: 41,
	url: "https://www.chess.com/game/live/4",
	endTime: "2026-12-21T10:00:00.000Z",
	colour: "white",
	fen: BACK_RANK,
	played: "h2h3",
	best: "e3e8",
	pv: ["e3e8", "d8e8", "e2e8"],
	moveEvals: [cp("e2e1", 0), mate("e3e8", 1), cp("h2h3", 10), cp("e3d3", -500)],
	winBefore: 99,
	phase: "endgame",
	area: "endgame",
	tags: [],
	combination: {
		length: 2,
		steps: [
			{
				step: 2,
				reply: "d8e8",
				fen: after(BACK_RANK, "e3e8", "d8e8"),
				lineMove: "e2e8",
				moveEvals: [mate("e2e8", 0), cp("e2e4", 600)],
			},
		],
		tailPv: [],
	},
};
