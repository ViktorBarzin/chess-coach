import type { Outcome } from "./types";

/** chess.com result codes that end a Game in a draw. */
const DRAWS: ReadonlySet<string> = new Set([
	"agreed",
	"repetition",
	"stalemate",
	"insufficient",
	"50move",
	"timevsinsufficient",
]);

/**
 * One side's chess.com result code as an Outcome: "win" is a win, the draw
 * codes are a draw, every other code ("checkmated", "resigned", "timeout",
 * "abandoned", ...) is a loss.
 */
export function outcome(chesscomResult: string): Outcome {
	if (chesscomResult === "win") return "win";
	return DRAWS.has(chesscomResult) ? "draw" : "loss";
}
