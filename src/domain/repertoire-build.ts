/**
 * The base tree builder (plan 003, "Base tree"): pure, run by the server
 * only. It returns the tree and the explorer answers and engine evaluations
 * it lacked (`needs`), which the server fetches before building again.
 *
 * The walk starts at the start position and follows edges:
 * - Player to move, reached by 2 or more Games, full move 12 or less: the
 *   Repertoire move (most played, or the engine's best as a correction).
 * - Opponent to move, reached by 2 or more Games: every reply the Games
 *   played whose position the Games reached 2 or more times, then every
 *   explorer reply with a 5% share the Games do not already follow. An
 *   explorer reply's position gets one answer and its branch ends.
 * - Edits: a replaced move's position gets explorer replies as if the Games
 *   reached it; an added reply's position gets an answer.
 *
 * A node's content depends only on its position, the lowest ply it is
 * reached at and how it was entered (an answer is owed, an edit created
 * it). Those only grow during the walk, so the walk runs to a fixed point
 * and the same input always gives the same tree, whatever the order.
 */
import {
	childKey,
	fullMoveOfPly,
	lineKeys,
	START_KEY,
	sideToMoveAt,
} from "./position-key";
import { winningEdits } from "./repertoire-edits";
import {
	BANDS,
	type Band,
	type BaseNode,
	type BaseTree,
	type BuildInput,
	CORRECTION_POINTS,
	EXPLORER_MIN_SHARE,
	type GameLine,
	type MoveSource,
	type Need,
	type PlyEval,
	type PositionKey,
	REPERTOIRE_LAST_MOVE,
	REPERTOIRE_MIN_GAMES,
	type RepertoireEditEntry,
	type Results,
} from "./repertoire-types";
import type { Colour } from "./types";
import { sideToMove, winChance } from "./win-chance";

/** Positions indexed per Game: one past the last answer a line can hold (Black's move 12 is ply 23). */
const LAST_INDEXED_PLY = 2 * REPERTOIRE_LAST_MOVE + 1;

interface Occurrence {
	gameId: string;
	ply: number;
}

/** What the Games say about one position. */
interface PositionStats {
	reached: number;
	results: Results;
	/** Each move played there, with the first time each Game played it. */
	moves: Map<string, Occurrence[]>;
}

/** How a node was entered; only grows during the walk. */
interface Entry {
	ply: number;
	/** Player to move: an answer is owed here (an explorer reply or an added reply led here). */
	answer: "reply_answer" | "edit_extension" | null;
	/** Opponent to move: a replaced move led here, so explorer replies are added though no Game reached it. */
	edit: boolean;
}

export function buildBase(input: BuildInput): {
	tree: BaseTree;
	needs: Need[];
} {
	const { colour } = input;
	const index = indexGames(input.games.filter((g) => g.colour === colour));
	const edits = editedSlots(input.edits, colour);
	const empty: PositionStats = {
		reached: 0,
		results: { w: 0, d: 0, l: 0 },
		moves: new Map(),
	};
	const statsOf = (key: PositionKey) => index.get(key) ?? empty;

	const entries = new Map<PositionKey, Entry>();
	const nodes = new Map<PositionKey, BaseNode>();
	const needs = new Map<PositionKey, Need>();
	const queue: PositionKey[] = [];

	const reach = (key: PositionKey | null, next: Entry) => {
		if (key === null) return;
		const had = entries.get(key);
		if (!had) {
			entries.set(key, next);
			queue.push(key);
			return;
		}
		const merged: Entry = {
			ply: Math.min(had.ply, next.ply),
			answer: strongerAnswer(had.answer, next.answer),
			edit: had.edit || next.edit,
		};
		if (
			merged.ply !== had.ply ||
			merged.answer !== had.answer ||
			merged.edit !== had.edit
		) {
			entries.set(key, merged);
			queue.push(key);
		}
	};
	const plain = (ply: number): Entry => ({ ply, answer: null, edit: false });

	reach(START_KEY, plain(0));
	for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
		const entry = entries.get(key) as Entry;
		const stats = statsOf(key);
		const node: BaseNode = {
			reached: stats.reached,
			results: { ...stats.results },
			ply: entry.ply,
		};
		needs.delete(key);
		const childPly = entry.ply + 1;

		if (sideToMoveAt(key) === colour) {
			if (fullMoveOfPly(entry.ply) <= REPERTOIRE_LAST_MOVE) {
				const own =
					stats.reached >= REPERTOIRE_MIN_GAMES || entry.answer !== null
						? chooseOwnMove(key, stats, input, colour)
						: null;
				if (own) {
					node.move = own;
				} else if (entry.answer !== null) {
					const best = input.repertoireEvals[key]?.best ?? null;
					if (best !== null && childKey(key, best) !== null) {
						node.move = { uci: best, source: entry.answer };
					} else {
						needs.set(key, { kind: "eval", key });
					}
				}
				if (node.move) reach(childKey(key, node.move.uci), plain(childPly));
			}
			const replaced = edits.replace.get(key);
			if (replaced !== undefined) {
				reach(childKey(key, replaced), { ...plain(childPly), edit: true });
			}
		} else {
			if (fullMoveOfPly(childPly) <= REPERTOIRE_LAST_MOVE) {
				const replies: NonNullable<BaseNode["replies"]> = [];
				if (stats.reached >= REPERTOIRE_MIN_GAMES) {
					const followed = [...stats.moves]
						.map(([uci, occ]) => ({
							uci,
							count: occ.length,
							child: childKey(key, uci),
						}))
						.filter(
							(m) =>
								m.child !== null &&
								statsOf(m.child).reached >= REPERTOIRE_MIN_GAMES,
						)
						.sort((a, b) => b.count - a.count || compare(a.uci, b.uci));
					for (const m of followed) {
						replies.push({ uci: m.uci, source: "games" });
						reach(m.child, plain(childPly));
					}
				}
				// A cached answer builds replies even while the explorer is off,
				// so a refused or missing token adds no new reply but drops
				// none either; only asking needs the explorer.
				if (stats.reached >= REPERTOIRE_MIN_GAMES || entry.edit) {
					const answer = input.explorer[key];
					if (!answer) {
						if (input.explorerAvailable)
							needs.set(key, { kind: "explorer", key, band: input.band });
					} else if (answer.total > 0) {
						const source =
							stats.reached >= REPERTOIRE_MIN_GAMES
								? "reply_answer"
								: "edit_extension";
						const common = answer.moves
							.filter((m) => m.games / answer.total >= EXPLORER_MIN_SHARE)
							.sort((a, b) => b.games - a.games || compare(a.uci, b.uci));
						for (const m of common) {
							if (replies.some((r) => r.uci === m.uci)) continue;
							const child = childKey(key, m.uci);
							if (child === null) continue;
							replies.push({
								uci: m.uci,
								source: "explorer",
								share: m.games / answer.total,
							});
							reach(child, { ...plain(childPly), answer: source });
						}
					}
				}
				if (replies.length > 0) node.replies = replies;
			}
			for (const uci of edits.addReply.get(key) ?? []) {
				reach(childKey(key, uci), {
					...plain(childPly),
					answer: "edit_extension",
				});
			}
		}
		nodes.set(key, node);
	}

	return {
		tree: {
			colour,
			builtAt: input.builtAt,
			seq: input.seq,
			explorer: input.explorerAvailable ? "used" : "unavailable",
			nodes: Object.fromEntries([...nodes].sort(([a], [b]) => compare(a, b))),
		},
		needs: [...needs.values()].sort(
			(a, b) => compare(a.kind, b.kind) || compare(a.key, b.key),
		),
	};
}

/** The explorer band that holds `rating` (`repertoire.rating-band`). */
export function bandFor(rating: number): Band {
	let band: Band = BANDS[0] as Band;
	for (const b of BANDS) if (rating >= b) band = b;
	return band;
}

/** The bands the explorer is asked for: `band` and the one above; 2500 alone. */
export function explorerRatings(band: Band): Band[] {
	const above = BANDS[BANDS.indexOf(band) + 1];
	return above === undefined ? [band] : [band, above];
}

function compare(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

function strongerAnswer(
	a: Entry["answer"],
	b: Entry["answer"],
): Entry["answer"] {
	if (a === "reply_answer" || b === "reply_answer") return "reply_answer";
	return a ?? b;
}

/** Each position the Games reached up to just past move 12, counted once per Game. */
function indexGames(
	games: readonly GameLine[],
): Map<PositionKey, PositionStats> {
	const index = new Map<PositionKey, PositionStats>();
	const sorted = [...games].sort((a, b) => compare(a.gameId, b.gameId));
	for (const game of sorted) {
		const seen = new Set<PositionKey>();
		const keys = lineKeys(game.uci, LAST_INDEXED_PLY);
		keys.forEach((key, ply) => {
			if (seen.has(key)) return;
			seen.add(key);
			let stats = index.get(key);
			if (!stats) {
				stats = {
					reached: 0,
					results: { w: 0, d: 0, l: 0 },
					moves: new Map(),
				};
				index.set(key, stats);
			}
			stats.reached++;
			stats.results[RESULT_KEY[game.result]]++;
			// The move from the last indexed position is outside every line.
			if (ply + 1 < keys.length) {
				const uci = game.uci[ply] as string;
				const occ = stats.moves.get(uci) ?? [];
				occ.push({ gameId: game.gameId, ply });
				stats.moves.set(uci, occ);
			}
		});
	}
	return index;
}

const RESULT_KEY = { win: "w", draw: "d", loss: "l" } as const;

/**
 * The Player's own move at a position (`repertoire.most-played`,
 * `repertoire.corrected`): the move played in the most Games, ties to the
 * higher win chance after it, then UCI order. When it lost
 * `CORRECTION_POINTS` or more in the Analysis, the engine's best move.
 */
function chooseOwnMove(
	key: PositionKey,
	stats: PositionStats,
	input: BuildInput,
	colour: Colour,
): { uci: string; source: MoveSource } | null {
	const candidates = [...stats.moves].map(([uci, occ]) => {
		const scored = scoredOccurrence(occ, input.evals);
		const winAfter = scored
			? winChance(scored.after, colour, sideToMove(scored.ply + 1))
			: Number.NEGATIVE_INFINITY;
		return { uci, count: occ.length, scored, winAfter };
	});
	candidates.sort(
		(a, b) =>
			b.count - a.count || b.winAfter - a.winAfter || compare(a.uci, b.uci),
	);
	const top = candidates[0];
	if (!top) return null;
	if (top.scored) {
		const { before, ply } = top.scored;
		const loss = winChance(before, colour, sideToMove(ply)) - top.winAfter;
		const best = before.best;
		if (
			loss >= CORRECTION_POINTS &&
			best !== null &&
			best !== top.uci &&
			childKey(key, best) !== null
		) {
			return { uci: best, source: "correction" };
		}
	}
	return { uci: top.uci, source: "most_played" };
}

function scorable(e: PlyEval | undefined): e is PlyEval {
	return e !== undefined && (e.cp !== null || e.mate !== null);
}

/** The first Game, by id, with an eval before and after the move. */
function scoredOccurrence(
	occ: readonly Occurrence[],
	evals: BuildInput["evals"],
): { ply: number; before: PlyEval; after: PlyEval } | null {
	for (const o of occ) {
		const rows = evals[o.gameId];
		const before = rows?.[o.ply];
		const after = rows?.[o.ply + 1];
		if (scorable(before) && scorable(after)) {
			return { ply: o.ply, before, after };
		}
	}
	return null;
}

/** The Player's moves and added replies that hold their slot (`winningEdits`). */
function editedSlots(
	edits: readonly RepertoireEditEntry[],
	colour: Colour,
): { replace: Map<PositionKey, string>; addReply: Map<PositionKey, string[]> } {
	const replace = new Map<PositionKey, string>();
	const addReply = new Map<PositionKey, string[]>();
	for (const { op, positionKey, uci } of winningEdits(edits, colour)) {
		if (uci === undefined) continue;
		if (op === "replace") replace.set(positionKey, uci);
		if (op === "add_reply") {
			addReply.set(
				positionKey,
				[...(addReply.get(positionKey) ?? []), uci].sort(),
			);
		}
	}
	return { replace, addReply };
}
