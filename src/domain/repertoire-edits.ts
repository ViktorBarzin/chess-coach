/**
 * The Player's edits applied on top of a base tree (plan 003, "Edits"):
 * pure, run on the device and the server. The latest edit per slot by
 * `(madeAt, id)` wins (004 `edits.later-wins`); `reset` clears the slot.
 */
import { openingDrillId } from "./drill-id";
import { childKey, fullMoveOfPly, START_KEY } from "./position-key";
import {
	type BaseTree,
	type EffectiveNode,
	type EffectiveTree,
	type OpeningDrill,
	type PositionKey,
	REPERTOIRE_LAST_MOVE,
	type RepertoireData,
	type RepertoireEditEntry,
	type RepertoireEditPayload,
} from "./repertoire-types";
import type { Colour } from "./types";

/** The side to move at `key`: its second FEN field. */
export function sideToMove(key: PositionKey): Colour {
	return key.split(" ")[1] === "b" ? "black" : "white";
}

/** The slot an edit writes (data-model.md, "Edit slot rules"), or null for a malformed edit. */
function slotOf(p: RepertoireEditPayload): string | null {
	switch (p.op) {
		case "replace":
			return p.uci === undefined ? null : `${p.positionKey}\n`;
		case "reset":
			return `${p.positionKey}\n${p.uci ?? ""}`;
		case "add_reply":
		case "remove_reply":
			return p.uci === undefined ? null : `${p.positionKey}\n${p.uci}`;
	}
}

function later(a: RepertoireEditEntry, b: RepertoireEditEntry): boolean {
	return a.madeAt !== b.madeAt ? a.madeAt > b.madeAt : a.id > b.id;
}

/**
 * The edits of `colour` that hold their slot: per slot the latest by
 * `(madeAt, id)` (004 `edits.later-wins`). A slot whose latest edit is a
 * `reset` holds none, so it follows the base again. buildBase reads the
 * same list, so the builder and applyEdits cannot disagree on which edit
 * wins.
 */
export function winningEdits(
	edits: readonly RepertoireEditEntry[],
	colour: Colour,
): RepertoireEditPayload[] {
	const winners = new Map<string, RepertoireEditEntry>();
	for (const e of edits) {
		if (e.payload.colour !== colour) continue;
		const slot = slotOf(e.payload);
		if (slot === null) continue;
		const held = winners.get(slot);
		if (held === undefined || later(e, held)) winners.set(slot, e);
	}
	return [...winners.values()]
		.map((e) => e.payload)
		.filter((p) => p.op !== "reset");
}

/** Whether a Player move can still follow a node at `ply` within `repertoire.depth`. */
function lineGoesOn(ply: number, playerToMove: boolean): boolean {
	return fullMoveOfPly(playerToMove ? ply : ply + 1) <= REPERTOIRE_LAST_MOVE;
}

export function applyEdits(
	base: BaseTree,
	edits: readonly RepertoireEditEntry[],
): EffectiveTree {
	const colour = base.colour;
	const moveEdits = new Map<PositionKey, string>();
	const replyEdits = new Map<PositionKey, Map<string, "add" | "remove">>();
	for (const { op, positionKey, uci } of winningEdits(edits, colour)) {
		if (uci === undefined) continue;
		if (op === "replace") {
			moveEdits.set(positionKey, uci);
			continue;
		}
		const at = replyEdits.get(positionKey) ?? new Map();
		at.set(uci, op === "add_reply" ? "add" : "remove");
		replyEdits.set(positionKey, at);
	}
	const moveEdit = (key: PositionKey) => moveEdits.get(key);

	// Walk from the start through effective moves and replies, so whatever
	// a removed reply or a replaced move cut off is left out.
	const nodes: Record<PositionKey, EffectiveNode> = {};
	const queue: { key: PositionKey; ply: number; addedReply: boolean }[] = [
		{ key: START_KEY, ply: 0, addedReply: false },
	];
	for (let i = 0; i < queue.length; i++) {
		const { key, ply: walkedPly, addedReply } = queue[i] as (typeof queue)[0];
		if (nodes[key] !== undefined) continue;
		const b = base.nodes[key];
		const ply = b?.ply ?? walkedPly;
		const playerToMove = sideToMove(key) === colour;
		const node: EffectiveNode = {
			reached: b?.reached ?? 0,
			results: b ? { ...b.results } : { w: 0, d: 0, l: 0 },
			ply,
		};
		nodes[key] = node;
		const next = (uci: string, added: boolean) => {
			const child = childKey(key, uci);
			if (child !== null)
				queue.push({ key: child, ply: ply + 1, addedReply: added });
			return child !== null;
		};

		if (playerToMove) {
			const edited = moveEdit(key);
			if (edited !== undefined && childKey(key, edited) !== null) {
				node.move = { uci: edited, source: "edit" };
			} else if (b?.move) {
				node.move = { ...b.move };
			}
			if (node.move) next(node.move.uci, false);
			else if ((b === undefined || addedReply) && lineGoesOn(ply, playerToMove))
				node.pending = true;
			continue;
		}

		const changes = replyEdits.get(key);
		const replies: NonNullable<EffectiveNode["replies"]> = [];
		for (const r of b?.replies ?? []) {
			if (changes?.get(r.uci) === "remove") continue;
			if (next(r.uci, false)) replies.push({ ...r });
		}
		const added = [...(changes?.entries() ?? [])]
			.filter(
				([uci, op]) => op === "add" && !replies.some((r) => r.uci === uci),
			)
			.map(([uci]) => uci)
			.sort();
		for (const uci of added) {
			if (next(uci, true)) replies.push({ uci, source: "edit" });
		}
		if (replies.length > 0) node.replies = replies;
		else if (b === undefined && lineGoesOn(ply, playerToMove))
			node.pending = true;
	}
	return { colour, nodes };
}

/** Both colours' effective trees from the bases and the edits, White first. */
export function effectiveTrees(data: RepertoireData): EffectiveTree[] {
	return [...data.bases]
		.sort((a, b) => (a.colour === b.colour ? 0 : a.colour === "white" ? -1 : 1))
		.map((base) => applyEdits(base, data.edits));
}

/**
 * One Opening Drill per Player move in the tree (`opening-drill.per-move`),
 * the most reached first, then by ID.
 */
export function openingDrills(tree: EffectiveTree): OpeningDrill[] {
	const drills: OpeningDrill[] = [];
	for (const [positionKey, node] of Object.entries(tree.nodes)) {
		if (node.move === undefined) continue;
		drills.push({
			id: openingDrillId(tree.colour, positionKey, node.move.uci),
			colour: tree.colour,
			positionKey,
			uci: node.move.uci,
			reached: node.reached,
		});
	}
	return drills.sort(
		(a, b) => b.reached - a.reached || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
	);
}
