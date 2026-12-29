/**
 * What the Repertoire page shows of one position and of a whole tree,
 * derived from an effective tree. Pure and client-safe.
 */
import { uciToSan } from "#/components/format";
import { openingDrillId } from "#/domain/drill-id";
import { mainLine, pathTo } from "#/domain/opening-lines";
import {
	type OpeningInfo,
	type OpeningsTable,
	openingAt,
} from "#/domain/openings";
import { childKey, START_KEY, sideToMoveAt } from "#/domain/position-key";
import type {
	EffectiveNode,
	EffectiveTree,
	PositionKey,
} from "#/domain/repertoire-types";
import type { DrillId } from "#/domain/training-types";
import type { Colour } from "#/domain/types";

/** A position key is the first four FEN fields; the clocks make it a FEN. */
export function fenOf(key: PositionKey): string {
	return `${key} 0 1`;
}

export interface MoveInfo {
	uci: string;
	san: string;
	source: NonNullable<EffectiveNode["move"]>["source"];
	/** The position after the move; null only for a move the key cannot take. */
	child: PositionKey | null;
	drillId: DrillId;
}

export interface ReplyInfo {
	uci: string;
	san: string;
	source: NonNullable<EffectiveNode["replies"]>[number]["source"];
	share?: number;
	child: PositionKey | null;
}

export interface PositionInfo {
	key: PositionKey;
	fen: string;
	toMove: Colour;
	/** The Player is to move here: the position holds a Repertoire move. */
	playerToMove: boolean;
	/** Null for a position the tree does not hold (yet). */
	node: EffectiveNode | null;
	move: MoveInfo | null;
	replies: ReplyInfo[];
	/** Below an edit the base does not hold yet: the rest of this line is being built. */
	pending: boolean;
}

function san(key: PositionKey, uci: string): string {
	return uciToSan(fenOf(key), [uci])[0] ?? uci;
}

export function positionInfo(
	tree: EffectiveTree,
	key: PositionKey,
): PositionInfo {
	const node = tree.nodes[key] ?? null;
	const toMove = sideToMoveAt(key);
	const move = node?.move
		? {
				uci: node.move.uci,
				san: san(key, node.move.uci),
				source: node.move.source,
				child: childKey(key, node.move.uci),
				drillId: openingDrillId(tree.colour, key, node.move.uci),
			}
		: null;
	const replies = (node?.replies ?? []).map((r) => ({
		uci: r.uci,
		san: san(key, r.uci),
		source: r.source,
		share: r.share,
		child: childKey(key, r.uci),
	}));
	return {
		key,
		fen: fenOf(key),
		toMove,
		playerToMove: toMove === tree.colour,
		node,
		move,
		replies,
		pending: node === null ? key !== START_KEY : node.pending === true,
	};
}

/** A tree with no move at the start position: the colour is empty. */
export function isEmpty(tree: EffectiveTree): boolean {
	const start = tree.nodes[START_KEY];
	return !start || (!start.move && (start.replies ?? []).length === 0);
}

export interface OutlineRow {
	/** The position the move is played in. */
	key: PositionKey;
	uci: string;
	/** With its move number: "1. e4", "1... e5". */
	label: string;
	by: "player" | "opponent";
	child: PositionKey | null;
	depth: number;
}

/**
 * The tree as rows from the start position, depth first, Player moves and
 * opponent replies alike. A position reached by two move orders is
 * listed under the first one only (`repertoire.transpositions`).
 */
export function outline(tree: EffectiveTree): OutlineRow[] {
	const rows: OutlineRow[] = [];
	const seen = new Set<PositionKey>();
	function walk(key: PositionKey, depth: number) {
		if (seen.has(key)) return;
		seen.add(key);
		const node = tree.nodes[key];
		if (!node) return;
		const white = sideToMoveAt(key) === "white";
		const number = `${Math.floor(node.ply / 2) + 1}${white ? "." : "..."}`;
		const moves = [
			...(node.move ? [node.move.uci] : []),
			...(node.replies ?? []).map((r) => r.uci),
		];
		for (const uci of moves) {
			const child = childKey(key, uci);
			rows.push({
				key,
				uci,
				label: `${number} ${san(key, uci)}`,
				by: sideToMoveAt(key) === tree.colour ? "player" : "opponent",
				child,
				depth,
			});
			if (child) walk(child, depth + 1);
		}
	}
	walk(START_KEY, 0);
	return rows;
}

export interface MainLineRow {
	/** The position the move is played in. */
	key: PositionKey;
	uci: string;
	san: string;
	/** The move number before the move: "1." for White, "1..." for Black when the list starts with it, else empty. */
	number: string;
	by: "player" | "opponent";
	/** The position after the move, which the move links to. */
	child: PositionKey | null;
	/** The first Player move of the line: the move the Player plays next. */
	next: boolean;
}

export interface OpeningView {
	/** Null until the table loads, and where no position on the line is named. */
	opening: OpeningInfo | null;
	mainLine: MainLineRow[];
}

/**
 * What the page tells about the opening at `key` (spec 003 US5): its name,
 * ECO code and note, by the line `pathTo` gives (`opening-info.name`,
 * `opening-info.style-note`), and the main line from it with the Player's
 * next move marked (`opening-info.main-line`).
 */
export function openingView(
	tree: EffectiveTree,
	key: PositionKey,
	table: OpeningsTable | null,
): OpeningView {
	const path = table === null ? null : pathTo(tree, key);
	const opening =
		table === null || path === null ? null : openingAt(path, table);
	let marked = false;
	const rows = mainLine(tree, key).map((move, i): MainLineRow => {
		const ply = tree.nodes[move.positionKey]?.ply ?? 0;
		const white = sideToMoveAt(move.positionKey) === "white";
		const moveNo = Math.floor(ply / 2) + 1;
		const next = !marked && move.by === "player";
		if (next) marked = true;
		return {
			key: move.positionKey,
			uci: move.uci,
			san: move.san,
			number: white ? `${moveNo}.` : i === 0 ? `${moveNo}...` : "",
			by: move.by,
			child: childKey(move.positionKey, move.uci),
			next,
		};
	});
	return { opening, mainLine: rows };
}
