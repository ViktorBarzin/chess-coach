/**
 * Drill IDs are made from their source, so the device and the server name a
 * Drill the same way with no round trip (plan 002, "Drill identity").
 */
import type { PositionKey } from "./repertoire-types";
import type { DrillId, DrillSource } from "./training-types";
import type { Colour } from "./types";

export function mistakeDrillId(gameId: string, ply: number): DrillId {
	return `m:${gameId}:${ply}`;
}

export function puzzleDrillId(puzzleId: string): DrillId {
	return `p:${puzzleId}`;
}

/** One Repertoire move: the Player's `uci` at `positionKey` in `colour`'s tree (spec 003). */
export function openingDrillId(
	colour: Colour,
	positionKey: PositionKey,
	uci: string,
): DrillId {
	return `o:${colour}:${positionKey}:${uci}`;
}

/** The source an ID names, or null for an ID no Drill can have. */
export function parseDrillId(id: string): DrillSource | null {
	const [prefix, ...rest] = id.split(":");
	switch (prefix) {
		case "m": {
			if (rest.length !== 2) return null;
			const [gameId = "", plyText = ""] = rest;
			if (gameId === "" || !/^\d+$/.test(plyText)) return null;
			return { kind: "mistake", gameId, ply: Number(plyText) };
		}
		case "p": {
			if (rest.length !== 1 || rest[0] === "") return null;
			return { kind: "puzzle", puzzleId: rest[0] ?? "" };
		}
		case "o": {
			// A position key may hold colons; the colour is first, the move last.
			if (rest.length < 3) return null;
			const colour = rest[0];
			const uci = rest[rest.length - 1] ?? "";
			const positionKey = rest.slice(1, -1).join(":");
			if (colour !== "white" && colour !== "black") return null;
			if (positionKey === "" || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci))
				return null;
			return { kind: "opening", colour, positionKey, uci };
		}
		default:
			return null;
	}
}
