/**
 * Skeleton stub: the owner of this file replaces it. The exports are the
 * shape other modules compile against.
 */
import type { Phase } from "./types";

/** The FEN before move `ply` (0-based) of a Game given as UCI moves. */
export function fenAt(_moves: string[], _ply: number): string {
	throw new Error("not implemented");
}

/** The Game phase of a position. */
export function phaseOf(_fen: string, _ply: number): Phase {
	throw new Error("not implemented");
}
