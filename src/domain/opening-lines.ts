/**
 * Opening Drill lines (plan 003, "Opening Drills"): which lines a Session
 * plays to cover the due Opening Drills, and how a Player move in a line is
 * judged, the line to a position and its main line. Pure and client-safe.
 */
import { Chess } from "chess.js";

import { openingDrillId } from "./drill-id";
import { childKey, positionKey, START_KEY, sideToMoveAt } from "./position-key";
import type {
	EffectiveNode,
	EffectiveTree,
	Line,
	LineJudgement,
	LineStep,
	PositionKey,
} from "./repertoire-types";
import type { DrillId } from "./training-types";

interface Edge {
	from: PositionKey;
	uci: string;
}

/**
 * The fewest lines from move 1 that cover every due Opening Drill
 * (`opening-drill.cover-due`). Each position is reached through its most
 * reached parent (ties by key, then move), nearer the start than itself, so
 * every position has one path. A line ends after its last due move, and a
 * due move on the path to another due move needs no line of its own.
 * Branches with no due move are never played.
 */
export function chooseLines(
	tree: EffectiveTree,
	dueIds: ReadonlySet<DrillId>,
): Line[] {
	const { nodes, colour } = tree;
	if (nodes[START_KEY] === undefined) return [];
	const parent = parents(tree);

	const dueAt = (key: PositionKey): boolean => {
		const move = nodes[key]?.move;
		return (
			move !== undefined &&
			sideToMoveAt(key) === colour &&
			dueIds.has(openingDrillId(colour, key, move.uci))
		);
	};

	// The parent tree, walked from the start: a due position with no due
	// position below it ends a line.
	const below = new Map<PositionKey, Edge[]>();
	for (const [to, edge] of parent) {
		const list = below.get(edge.from) ?? [];
		list.push({ from: to, uci: edge.uci });
		below.set(edge.from, list);
	}
	for (const list of below.values())
		list.sort(
			(a, b) =>
				(nodes[b.from]?.reached ?? 0) - (nodes[a.from]?.reached ?? 0) ||
				compare(a.uci, b.uci),
		);

	const ends: PositionKey[] = [];
	const visit = (key: PositionKey): boolean => {
		let dueBelow = false;
		for (const child of below.get(key) ?? []) {
			if (visit(child.from)) dueBelow = true;
		}
		if (dueAt(key) && !dueBelow) ends.push(key);
		return dueBelow || dueAt(key);
	};
	visit(START_KEY);

	return ends.map((end) => {
		const path: Edge[] = [];
		const lastMove = nodes[end]?.move?.uci as string;
		path.push({ from: end, uci: lastMove });
		for (let key = end; key !== START_KEY; ) {
			const edge = parent.get(key) as Edge;
			path.push(edge);
			key = edge.from;
		}
		path.reverse();
		const steps: LineStep[] = path.map(({ from, uci }) =>
			sideToMoveAt(from) === colour
				? {
						positionKey: from,
						uci,
						by: "player",
						drillId: openingDrillId(colour, from, uci),
					}
				: { positionKey: from, uci, by: "opponent" },
		);
		return { colour, steps };
	});
}

/**
 * One parent per position: the most reached among the positions nearer the
 * start (ties by key, then move), so every position has one path from the
 * start. The walk `chooseLines` and `pathTo` share.
 */
function parents(tree: EffectiveTree): Map<PositionKey, Edge> {
	const { nodes } = tree;
	// Every edge of the tree, and each position's distance from the start.
	const children = new Map<PositionKey, { uci: string; to: PositionKey }[]>();
	const depth = new Map<PositionKey, number>([[START_KEY, 0]]);
	const order: PositionKey[] = [START_KEY];
	for (let i = 0; i < order.length; i++) {
		const key = order[i] as PositionKey;
		const node = nodes[key];
		if (node === undefined) continue;
		const moves = node.move
			? [node.move.uci]
			: (node.replies ?? []).map((r) => r.uci);
		const out: { uci: string; to: PositionKey }[] = [];
		for (const uci of moves) {
			const to = childKey(key, uci);
			if (to === null || nodes[to] === undefined) continue;
			out.push({ uci, to });
			if (!depth.has(to)) {
				depth.set(to, (depth.get(key) as number) + 1);
				order.push(to);
			}
		}
		children.set(key, out);
	}

	const parent = new Map<PositionKey, Edge>();
	for (const [from, out] of children) {
		for (const { uci, to } of out) {
			if ((depth.get(from) as number) >= (depth.get(to) as number)) continue;
			const held = parent.get(to);
			if (held === undefined || betterParent(tree, { from, uci }, held))
				parent.set(to, { from, uci });
		}
	}
	return parent;
}

/**
 * The keys from the start to `key`, both included, through the most reached
 * parent of each position: the line `chooseLines` plays to it, and the line
 * `openingAt` names it by (`opening-info.name`). Null when the tree does not
 * reach `key`.
 */
export function pathTo(
	tree: EffectiveTree,
	key: PositionKey,
): PositionKey[] | null {
	if (tree.nodes[START_KEY] === undefined || tree.nodes[key] === undefined)
		return null;
	const parent = parents(tree);
	const path = [key];
	for (let at = key; at !== START_KEY; ) {
		const edge = parent.get(at);
		if (edge === undefined) return null;
		path.push(edge.from);
		at = edge.from;
	}
	return path.reverse();
}

export interface MainLineMove {
	/** The position the move is played in. */
	positionKey: PositionKey;
	uci: string;
	san: string;
	by: "player" | "opponent";
}

/**
 * The Repertoire main line from `key` to the end of the line
 * (`opening-info.main-line`): the Player's move at Player positions; at
 * opponent positions the reply whose position the most Games reached, then
 * the higher explorer share, then the lower UCI. Stops where the tree has no
 * move, or at a position the line already passed.
 */
export function mainLine(
	tree: EffectiveTree,
	key: PositionKey,
): MainLineMove[] {
	const { nodes, colour } = tree;
	const line: MainLineMove[] = [];
	const seen = new Set<PositionKey>();
	let chess: Chess | null = null;
	for (let at = key; !seen.has(at); ) {
		seen.add(at);
		const node = nodes[at];
		if (node === undefined) break;
		const by = sideToMoveAt(at) === colour ? "player" : "opponent";
		const uci = by === "player" ? node.move?.uci : mainReply(tree, at, node);
		if (uci === undefined) break;
		chess ??= new Chess(`${at} 0 1`);
		let san: string;
		try {
			san = chess.move({
				from: uci.slice(0, 2),
				to: uci.slice(2, 4),
				promotion: uci.length > 4 ? uci.slice(4) : undefined,
			}).san;
		} catch {
			break;
		}
		line.push({ positionKey: at, uci, san, by });
		at = positionKey(chess.fen());
	}
	return line;
}

function mainReply(
	tree: EffectiveTree,
	at: PositionKey,
	node: EffectiveNode,
): string | undefined {
	const reachedAfter = (uci: string): number => {
		const to = childKey(at, uci);
		return to === null ? -1 : (tree.nodes[to]?.reached ?? 0);
	};
	const replies = (node.replies ?? []).map((r) => ({
		uci: r.uci,
		reached: reachedAfter(r.uci),
		share: r.share ?? 0,
	}));
	replies.sort(
		(a, b) =>
			b.reached - a.reached || b.share - a.share || compare(a.uci, b.uci),
	);
	return replies[0]?.uci;
}

function betterParent(tree: EffectiveTree, a: Edge, b: Edge): boolean {
	const ra = tree.nodes[a.from]?.reached ?? 0;
	const rb = tree.nodes[b.from]?.reached ?? 0;
	if (ra !== rb) return ra > rb;
	return (compare(a.from, b.from) || compare(a.uci, b.uci)) < 0;
}

function compare(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * One Try at a line's Player move: right only when `played` is the
 * Repertoire move (`opening-drill.solve`); a wrong Try is taken back and
 * the Player tries again (`opening-drill.wrong-try`).
 */
export function judgeLineMove(
	line: Line,
	step: number,
	played: string,
): LineJudgement {
	const s = line.steps[step];
	if (s === undefined || s.by !== "player")
		throw new Error(`step ${step} is not a Player move of the line`);
	return { right: played === s.uci, expected: s.uci };
}
