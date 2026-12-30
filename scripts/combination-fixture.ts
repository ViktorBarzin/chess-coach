/**
 * One Mistake Drill whose Combination is three Player moves long, for the
 * spec 002 Combination and Review e2e runs and spec 004
 * `mirror.combination` (seeded by scripts/seed-combination.ts).
 *
 * White: Ka1, Qh1, Re7, pawns a2, e2, g2. Black: Kb8, Rg8, Bb7, Nh2. The
 * Player (White) played g3 and lost 46 points; Qb1 mates in 3. The line
 * goes Qb1 Kc8 Qb6 Bf3 Qc7 mate. At step 2, Qxb7+ is right too (off the
 * engine line), and after it every Black reply leaves White a mate in one,
 * so the device engine's reply and verdict cannot vary. Each step's `wrong`
 * move is more than 5 points worse than the best.
 *
 * The scores are real Stockfish 19 output, one thread: `moveEvals` and
 * `stepEvals` at 100,000 nodes per move, the replies at 200,000 nodes
 * (engine/chess_coach_engine/analyse.py, `analyse_combination`). They are
 * stored data: nothing runs an engine to seed them.
 * scripts/combination-fixture.test.ts checks every property above.
 */
import type { MoveScore } from "#/domain/training-types";
import type { Colour } from "#/domain/types";

export interface ComboFixture {
	/** The Player's colour, the side to move in `fen`. */
	colour: Colour;
	/** The Mistake position. */
	fen: string;
	/** UCI, the move the Player made in the Game. */
	played: string;
	/** UCI, the line's first move: the best of `moveEvals`. */
	first: string;
	/** Steps 2 and 3: the opponent's reply into the step, the line's move, a wrong move. */
	steps: { reply: string; lineMove: string; wrong: string }[];
	/** UCI, a right move at step 2 that leaves the engine line. */
	altMove2: string;
	/** The engine line after the line's last move: empty, the line mates. */
	tailPv: string[];
	/** Every legal move of `fen`, from White's side, sorted by uci. */
	moveEvals: MoveScore[];
	/** Every legal move of each step's position, from White's side, sorted by uci. */
	stepEvals: MoveScore[][];
}

export const COMBO_FIXTURE: ComboFixture = {
	colour: "white",
	fen: "1k4r1/1b2R3/8/8/8/8/P3P1Pn/K6Q w - - 0 1",
	played: "g2g3",
	first: "h1b1",
	steps: [
		{ reply: "b8c8", lineMove: "b1b6", wrong: "b1e4" },
		{ reply: "b7f3", lineMove: "b6c7", wrong: "b6b8" },
	],
	altMove2: "b1b7",
	tailPv: [],
	moveEvals: [
		{ uci: "a1b1", cp: 937, mate: null },
		{ uci: "a1b2", cp: 1022, mate: null },
		{ uci: "a2a3", cp: 1015, mate: null },
		{ uci: "a2a4", cp: 1049, mate: null },
		{ uci: "e2e3", cp: 1095, mate: null },
		{ uci: "e2e4", cp: 1040, mate: null },
		{ uci: "e7b7", cp: 825, mate: null },
		{ uci: "e7c7", cp: 580, mate: null },
		{ uci: "e7d7", cp: 904, mate: null },
		{ uci: "e7e3", cp: 906, mate: null },
		{ uci: "e7e4", cp: 654, mate: null },
		{ uci: "e7e5", cp: 927, mate: null },
		{ uci: "e7e6", cp: 983, mate: null },
		{ uci: "e7e8", cp: 612, mate: null },
		{ uci: "e7f7", cp: 1008, mate: null },
		{ uci: "e7g7", cp: 573, mate: null },
		{ uci: "e7h7", cp: 1020, mate: null },
		{ uci: "g2g3", cp: 12, mate: null },
		{ uci: "g2g4", cp: 11, mate: null },
		{ uci: "h1b1", cp: null, mate: 3 },
		{ uci: "h1c1", cp: null, mate: 6 },
		{ uci: "h1d1", cp: null, mate: 9 },
		{ uci: "h1e1", cp: null, mate: 9 },
		{ uci: "h1f1", cp: -491, mate: null },
		{ uci: "h1g1", cp: null, mate: 6 },
		{ uci: "h1h2", cp: null, mate: 5 },
	],
	stepEvals: [
		[
			{ uci: "a1b2", cp: null, mate: 6 },
			{ uci: "a2a3", cp: 1295, mate: null },
			{ uci: "a2a4", cp: null, mate: 6 },
			{ uci: "b1b2", cp: 1289, mate: null },
			{ uci: "b1b3", cp: null, mate: 3 },
			{ uci: "b1b4", cp: null, mate: 4 },
			{ uci: "b1b5", cp: null, mate: 3 },
			{ uci: "b1b6", cp: null, mate: 2 },
			{ uci: "b1b7", cp: null, mate: 2 },
			{ uci: "b1c1", cp: null, mate: 3 },
			{ uci: "b1c2", cp: null, mate: 3 },
			{ uci: "b1d1", cp: null, mate: 4 },
			{ uci: "b1d3", cp: null, mate: 4 },
			{ uci: "b1e1", cp: null, mate: 6 },
			{ uci: "b1e4", cp: 1, mate: null },
			{ uci: "b1f1", cp: -526, mate: null },
			{ uci: "b1f5", cp: null, mate: 4 },
			{ uci: "b1g1", cp: null, mate: 4 },
			{ uci: "b1g6", cp: -492, mate: null },
			{ uci: "b1h1", cp: null, mate: 11 },
			{ uci: "b1h7", cp: null, mate: 4 },
			{ uci: "e2e3", cp: null, mate: 6 },
			{ uci: "e2e4", cp: null, mate: 6 },
			{ uci: "e7b7", cp: 1126, mate: null },
			{ uci: "e7c7", cp: 779, mate: null },
			{ uci: "e7d7", cp: 811, mate: null },
			{ uci: "e7e3", cp: 990, mate: null },
			{ uci: "e7e4", cp: 719, mate: null },
			{ uci: "e7e5", cp: 883, mate: null },
			{ uci: "e7e6", cp: 879, mate: null },
			{ uci: "e7e8", cp: 505, mate: null },
			{ uci: "e7f7", cp: null, mate: 6 },
			{ uci: "e7g7", cp: 496, mate: null },
			{ uci: "e7h7", cp: null, mate: 6 },
			{ uci: "g2g3", cp: null, mate: 6 },
			{ uci: "g2g4", cp: null, mate: 6 },
		],
		[
			{ uci: "a1b1", cp: null, mate: 3 },
			{ uci: "a1b2", cp: null, mate: 2 },
			{ uci: "a2a3", cp: null, mate: 2 },
			{ uci: "a2a4", cp: null, mate: 2 },
			{ uci: "b6a5", cp: null, mate: 3 },
			{ uci: "b6a6", cp: null, mate: 3 },
			{ uci: "b6a7", cp: null, mate: 3 },
			{ uci: "b6b1", cp: 819, mate: null },
			{ uci: "b6b2", cp: null, mate: 6 },
			{ uci: "b6b3", cp: null, mate: 4 },
			{ uci: "b6b4", cp: null, mate: 4 },
			{ uci: "b6b5", cp: null, mate: 4 },
			{ uci: "b6b7", cp: -500, mate: null },
			{ uci: "b6b8", cp: 16, mate: null },
			{ uci: "b6c5", cp: null, mate: 3 },
			{ uci: "b6c6", cp: -488, mate: null },
			{ uci: "b6c7", cp: null, mate: 1 },
			{ uci: "b6d4", cp: null, mate: 4 },
			{ uci: "b6d6", cp: null, mate: 2 },
			{ uci: "b6d8", cp: 2, mate: null },
			{ uci: "b6e3", cp: null, mate: 4 },
			{ uci: "b6e6", cp: null, mate: 2 },
			{ uci: "b6f2", cp: null, mate: 4 },
			{ uci: "b6f6", cp: null, mate: 4 },
			{ uci: "b6g1", cp: null, mate: 4 },
			{ uci: "b6g6", cp: 18, mate: null },
			{ uci: "b6h6", cp: null, mate: 4 },
			{ uci: "e2e3", cp: null, mate: 2 },
			{ uci: "e2e4", cp: null, mate: 2 },
			{ uci: "e2f3", cp: null, mate: 2 },
			{ uci: "e7a7", cp: null, mate: 3 },
			{ uci: "e7b7", cp: 873, mate: null },
			{ uci: "e7c7", cp: null, mate: 2 },
			{ uci: "e7d7", cp: 716, mate: null },
			{ uci: "e7e3", cp: 1066, mate: null },
			{ uci: "e7e4", cp: 901, mate: null },
			{ uci: "e7e5", cp: 1676, mate: null },
			{ uci: "e7e6", cp: null, mate: 8 },
			{ uci: "e7e8", cp: 700, mate: null },
			{ uci: "e7f7", cp: null, mate: 2 },
			{ uci: "e7g7", cp: 729, mate: null },
			{ uci: "e7h7", cp: null, mate: 3 },
			{ uci: "g2f3", cp: null, mate: 4 },
			{ uci: "g2g3", cp: null, mate: 2 },
			{ uci: "g2g4", cp: null, mate: 2 },
		],
	],
};
