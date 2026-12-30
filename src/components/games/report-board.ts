/**
 * The Game Report's board (005 `report.board`, `report.mistakes`): which
 * position shows at each step, and which moves are marked on it. Pure.
 */
import type { GameReportMistake, GameReportView } from "#/client/replica/views";
import { fens } from "#/domain/position";

export interface ReportBoard {
	/** The steps the Player can show, in order: plies, the position after that many moves. */
	steps: number[];
	/** The position at a step. */
	fenAt(ply: number): string;
	/** The Mistake played from the position at `ply`, if any. */
	mistakeAt(ply: number): GameReportMistake | undefined;
	/** The move that led to the position at `ply`, if the moves are known. */
	lastMoveAt(ply: number): string | null;
}

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/**
 * With the moves, every position from the start to the last move; a bundle
 * stored before 005 has no moves until the device pulls it again, and then
 * only the Mistakes' own positions show.
 */
export function reportBoard(
	report: Pick<GameReportView, "moves" | "mistakes">,
): ReportBoard {
	const byPly = new Map(report.mistakes.map((m) => [m.ply, m]));
	if (report.moves === null) {
		return {
			steps: report.mistakes.map((m) => m.ply),
			fenAt: (ply) => byPly.get(ply)?.fen ?? START,
			mistakeAt: (ply) => byPly.get(ply),
			lastMoveAt: () => null,
		};
	}
	const moves = report.moves;
	const positions = fens(moves);
	return {
		steps: positions.map((_, ply) => ply),
		fenAt: (ply) => positions[ply] ?? START,
		mistakeAt: (ply) => byPly.get(ply),
		lastMoveAt: (ply) => (ply > 0 ? (moves[ply - 1] ?? null) : null),
	};
}

/** The step before or after `ply`, staying at the ends. */
export function stepFrom(steps: readonly number[], ply: number, by: -1 | 1) {
	const at = steps.indexOf(ply);
	if (at === -1) return steps[0] ?? 0;
	return steps[Math.min(steps.length - 1, Math.max(0, at + by))] ?? ply;
}
