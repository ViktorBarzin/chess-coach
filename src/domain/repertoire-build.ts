/**
 * The base tree builder (plan 003, "Base tree"): pure, run by the server
 * only. It returns the tree and the explorer answers and engine evaluations
 * it lacked (`needs`), which the server fetches before building again.
 */
import type { Band, BaseTree, BuildInput, Need } from "./repertoire-types";

export function buildBase(_input: BuildInput): {
	tree: BaseTree;
	needs: Need[];
} {
	throw new Error("003: not built yet");
}

/** The explorer band that holds `rating` (`repertoire.rating-band`). */
export function bandFor(_rating: number): Band {
	throw new Error("003: not built yet");
}

/** The bands the explorer is asked for: `band` and the one above; 2500 alone. */
export function explorerRatings(_band: Band): Band[] {
	throw new Error("003: not built yet");
}
