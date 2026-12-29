/**
 * Opening Drill lines (plan 003, "Opening Drills"): which lines a Session
 * plays to cover the due Opening Drills, and how a Player move in a line is
 * judged. Pure and client-safe.
 */
import { openingDrillId } from "./drill-id";
import { childKey, START_KEY } from "./position-key";
import { sideToMove } from "./repertoire-edits";
import type {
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

	// One parent per position: the most reached among those nearer the start.
	const parent = new Map<PositionKey, Edge>();
	for (const [from, out] of children) {
		for (const { uci, to } of out) {
			if ((depth.get(from) as number) >= (depth.get(to) as number)) continue;
			const held = parent.get(to);
			if (held === undefined || betterParent(tree, { from, uci }, held))
				parent.set(to, { from, uci });
		}
	}

	const dueAt = (key: PositionKey): boolean => {
		const move = nodes[key]?.move;
		return (
			move !== undefined &&
			sideToMove(key) === colour &&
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
			sideToMove(from) === colour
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

function betterParent(tree: EffectiveTree, a: Edge, b: Edge): boolean {
	const ra = tree.nodes[a.from]?.reached ?? 0;
	const rb = tree.nodes[b.from]?.reached ?? 0;
	if (ra !== rb) return ra > rb;
	return (compare(a.from, b.from) || compare(a.uci, b.uci)) < 0;
}

function compare(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

/** Solved only when `played` is the Repertoire move (`opening-drill.solve`). */
export function judgeLineMove(
	line: Line,
	step: number,
	played: string,
): LineJudgement {
	const s = line.steps[step];
	if (s === undefined || s.by !== "player")
		throw new Error(`step ${step} is not a Player move of the line`);
	const solved = played === s.uci;
	return { solved, grade: solved ? "good" : "again", expected: s.uci };
}
