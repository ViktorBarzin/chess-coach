/**
 * The Player's edits applied on top of a base tree (plan 003, "Edits"):
 * pure, run on the device and the server. The latest edit per slot by
 * `(madeAt, id)` wins; `reset` clears the slot.
 */
import type {
	BaseTree,
	EffectiveTree,
	OpeningDrill,
	RepertoireData,
	RepertoireEditEntry,
} from "./repertoire-types";

export function applyEdits(
	_base: BaseTree,
	_edits: readonly RepertoireEditEntry[],
): EffectiveTree {
	throw new Error("003: not built yet");
}

/** Both colours' effective trees from the bases and the edits. */
export function effectiveTrees(_data: RepertoireData): EffectiveTree[] {
	throw new Error("003: not built yet");
}

/** One Opening Drill per Player move in the tree (`opening-drill.per-move`). */
export function openingDrills(_tree: EffectiveTree): OpeningDrill[] {
	throw new Error("003: not built yet");
}
