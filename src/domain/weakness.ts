/**
 * Skeleton stub: the owner of this file replaces it. The exports are the
 * shape other modules compile against.
 */
import type { AreaCosts, CostInput, FocusPick } from "./types";

/** The cost per Weakness Area candidate over the given Games. */
export function areaCosts(_input: CostInput): AreaCosts {
	throw new Error("not implemented");
}

/** The week's Focus from the costs, or how many more Analysed Games it needs. */
export function pickFocus(
	_costs: AreaCosts,
	_analysedGames: number,
): FocusPick {
	throw new Error("not implemented");
}
