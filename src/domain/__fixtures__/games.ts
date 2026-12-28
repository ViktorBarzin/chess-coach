/**
 * Hand-built test Games. The moves are legal but not good chess: the tests
 * feed their own evals, so only legality and the clocks matter.
 */
import type { GameForAnalysis, PositionEval, Score } from "../types";

/** 40 plies, 14 pieces other than kings and pawns throughout (no endgame). */
export const QUIET_MOVES = [
	"f2f3",
	"g8f6",
	"a2a4",
	"a7a6",
	"c2c4",
	"f6e4",
	"a4a5",
	"e4g3",
	"b2b3",
	"b7b5",
	"e2e3",
	"b5b4",
	"a1a3",
	"f7f6",
	"g1e2",
	"d7d5",
	"a3a1",
	"e8f7",
	"c1a3",
	"d8d7",
	"d2d3",
	"f7e8",
	"a3c1",
	"g3f5",
	"a1a4",
	"f5d6",
	"h2h4",
	"a8a7",
	"c1d2",
	"d6b5",
	"g2g3",
	"d7g4",
	"b1c3",
	"g4f4",
	"d1a1",
	"f4d4",
	"e2c1",
	"g7g5",
	"e3e4",
	"h7h5",
];

/** 3+2 blitz: 18000 cs start, 200 cs increment. */
export const BLITZ_TC = "180+2";
export const BLITZ_BASE_CS = 18_000;

/**
 * Clocks after each move (cs) when every move takes `spentCs`: each side's
 * clock goes down by spent and up by the increment.
 */
export function steadyClocks(
	plies: number,
	spentCs = 600,
	baseCs = BLITZ_BASE_CS,
	incCs = 200,
): number[] {
	return Array.from(
		{ length: plies },
		(_, ply) => baseCs - (Math.floor(ply / 2) + 1) * (spentCs - incCs),
	);
}

export function quietGame(
	over: Partial<GameForAnalysis> = {},
): GameForAnalysis {
	return {
		id: "quiet",
		moves: QUIET_MOVES,
		clocksCs: steadyClocks(QUIET_MOVES.length),
		timeControl: BLITZ_TC,
		timeClass: "blitz",
		whiteResult: "win",
		blackResult: "resigned",
		...over,
	};
}

const LEVEL: Score = { cp: 0, mate: null };

/**
 * One eval per position 0..n, level (cp 0) except the given plies, scores
 * from White's side. Each position's best move is "best<ply>".
 */
export function evalsFor(
	game: GameForAnalysis,
	scores: Record<number, Partial<Score>> = {},
): PositionEval[] {
	return Array.from({ length: game.moves.length + 1 }, (_, ply) => ({
		...LEVEL,
		mate: null,
		...scores[ply],
		ply,
		best: ply < game.moves.length ? `best${ply}` : null,
		pv: [],
	}));
}

/**
 * 34 plies of trades: the position before ply 19 (move 10, Black) is the
 * first with 6 or fewer pieces other than kings and pawns.
 */
export const EARLY_ENDGAME_MOVES = [
	"g2g4",
	"b7b5",
	"f1g2",
	"b8c6",
	"g2c6",
	"d7c6",
	"b1a3",
	"d8d2",
	"c1d2",
	"g8h6",
	"d2h6",
	"g7h6",
	"d1d7",
	"c8d7",
	"a3c4",
	"b5c4",
	"g4g5",
	"d7h3",
	"g1h3",
	"h6g5",
	"h3f4",
	"g5f4",
	"c2c3",
	"e7e5",
	"h2h4",
	"f8a3",
	"b2a3",
	"h8f8",
	"e2e3",
	"c6c5",
	"a1b1",
	"a8b8",
	"b1b8",
	"e8e7",
];

/**
 * 40 plies: the position before ply 34 (move 18, White) is the first with
 * 6 or fewer pieces other than kings and pawns.
 */
export const LATE_ENDGAME_MOVES = [
	"f2f4",
	"a7a5",
	"e1f2",
	"b7b6",
	"b1a3",
	"b8c6",
	"e2e4",
	"e7e5",
	"f2e1",
	"f8a3",
	"b2a3",
	"g8f6",
	"e1e2",
	"h8f8",
	"d2d4",
	"c6b4",
	"a3b4",
	"a8a6",
	"f4f5",
	"h7h5",
	"e2f2",
	"d8e7",
	"f1a6",
	"c8a6",
	"h2h4",
	"f6h7",
	"b4b5",
	"f8h8",
	"b5a6",
	"b6b5",
	"d4e5",
	"e7d6",
	"d1d6",
	"c7d6",
	"g2g4",
	"d6e5",
	"c1e3",
	"e8d8",
	"e3h6",
	"g7h6",
];

/**
 * LATE_ENDGAME_MOVES played on: two queens promote, so the position before
 * the last ply (56) has 7 pieces other than kings and pawns again.
 */
export const PROMOTION_AFTER_ENDGAME_MOVES = [
	...LATE_ENDGAME_MOVES,
	"a6a7",
	"b5b4",
	"a7a8q",
	"d8c7",
	"a2a3",
	"h5g4",
	"c2c4",
	"f7f6",
	"c4c5",
	"b4a3",
	"h4h5",
	"d7d6",
	"c5c6",
	"a3a2",
	"a1f1",
	"a2a1q",
	"a8b8",
];
