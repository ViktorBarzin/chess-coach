/**
 * Skeleton stub: the owner of this file replaces it. The exports are the
 * shape other modules compile against.
 */
import type {
	Colour,
	GameForAnalysis,
	MistakeScan,
	PositionEval,
	Thresholds,
} from "./types";

/** The Mistakes of one side of a Game, with loss, phase, tags and area, plus its Game flag. */
export function findMistakes(
	_game: GameForAnalysis,
	_evals: PositionEval[],
	_colour: Colour,
	_thresholds: Thresholds,
): MistakeScan {
	throw new Error("not implemented");
}
