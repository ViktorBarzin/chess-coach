/**
 * Skeleton stub: the owner of this file replaces it. The exports are the
 * shape other modules compile against.
 */
import type { Colour, TimeClass } from "#/domain/types";

/** chess.com answered 429 or 5xx: the queue backs off. */
export class ChesscomBusy extends Error {
	constructor(readonly status: number) {
		super(`chess.com busy (${status})`);
		this.name = "ChesscomBusy";
	}
}

/** A Game parsed at the boundary; nothing past this file sees raw chess.com JSON. */
export interface ImportedGame {
	id: string;
	url: string;
	white: string;
	black: string;
	whiteRating: number;
	blackRating: number;
	timeClass: TimeClass;
	timeControl: string;
	endTime: Date;
	whiteResult: string;
	blackResult: string;
	moves: string[];
	clocksCs: number[] | null;
	pgn: string;
}

export type MonthResult =
	| { kind: "unchanged" }
	| { kind: "games"; games: ImportedGame[]; etag: string | null };

export async function checkUsername(
	_username: string,
): Promise<"exists" | "not_found"> {
	throw new Error("not implemented");
}

/** The player's archive months, as `YYYY/MM`. */
export async function archives(_username: string): Promise<string[]> {
	throw new Error("not implemented");
}

export async function month(
	_username: string,
	_month: string,
	_etag: string | null,
): Promise<MonthResult> {
	throw new Error("not implemented");
}

/** The side `username` played in a Game. */
export function colourOf(_game: ImportedGame, _username: string): Colour {
	throw new Error("not implemented");
}
