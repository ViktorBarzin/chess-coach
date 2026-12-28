/**
 * The chess.com Published-Data API client (contracts/chesscom-client.md).
 *
 * - Serial: every request runs inside a Postgres transaction holding one
 *   advisory lock, so requests from the web pod (username check) and the
 *   jobs pod never overlap (`import.serial-requests`).
 * - Backoff: the single `import_status` row. While `delayed_until` is in the
 *   future a call throws `ChesscomBusy` without sending; a 429, a 5xx, any
 *   other status but 200, 304, 404 and 410 (a 403 from the CDN), or a
 *   network error doubles the wait from 60 s up to 30 min; a success resets
 *   it (`import.backs-off`). A 410 is chess.com's per-URL "never request
 *   this again", so it reads as not found and never delays other usernames.
 * - Polite: a User-Agent naming the app, its URL and a contact address
 *   (`import.identifies-app`).
 * - Boundary: chess.com JSON is parsed here. A Game becomes an
 *   `ImportedGame` or is dropped with a reason (`import.skips-others`).
 */
import { sql } from "drizzle-orm";
import { z } from "zod";

import { parsePgn } from "#/domain/pgn";
import type { Colour, TimeClass } from "#/domain/types";
import type { Db } from "#/server/db.server";
import { chesscomBaseUrl, chesscomUserAgent } from "#/server/env.server";
import { chesscomRequests } from "#/server/metrics.server";

/**
 * The advisory lock every chess.com request holds. Any fixed key works as
 * long as nothing else in the database uses it.
 */
export const CHESSCOM_LOCK_KEY = 4_301_772_519_008_311_043n;

const MIN_BACKOFF_S = 60;
const MAX_BACKOFF_S = 1800;
const REQUEST_TIMEOUT_MS = 30_000;

export const STANDARD_START =
	"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/** chess.com refused or failed (429, 5xx, no answer), or the backoff has not run out. */
export class ChesscomBusy extends Error {
	constructor(
		/** The HTTP status that caused the wait; 0 when no answer came back. */
		readonly status: number,
		/** No request goes out before then. */
		readonly retryAt: Date,
	) {
		super(`chess.com busy (${status}), retry at ${retryAt.toISOString()}`);
		this.name = "ChesscomBusy";
	}
}

/** A Game parsed at the boundary; nothing past this file sees raw chess.com JSON. */
export interface ImportedGame {
	/** chess.com's `uuid`. */
	id: string;
	url: string;
	/** Lowercase usernames. */
	white: string;
	black: string;
	whiteRating: number;
	blackRating: number;
	timeClass: TimeClass;
	timeControl: string;
	endTime: Date;
	whiteResult: string;
	blackResult: string;
	/** UCI moves. */
	moves: string[];
	/** Clock after each move in centiseconds; null when the PGN has none. */
	clocksCs: number[] | null;
	pgn: string;
}

export type DropReason =
	| "bullet"
	| "daily"
	| "variant"
	| "custom_start"
	| "unparsable";

export type MonthResult =
	| { kind: "unchanged" }
	| {
			kind: "games";
			games: ImportedGame[];
			dropped: { id: string; reason: DropReason }[];
			etag: string | null;
	  };

export interface ChesscomClient {
	checkUsername(username: string): Promise<"exists" | "not_found">;
	/** The player's archive months, `YYYY/MM`, ascending. */
	archives(username: string): Promise<string[]>;
	/** One monthly archive; `unchanged` when `etag` still matches (304). */
	month(
		username: string,
		month: string,
		etag: string | null,
	): Promise<MonthResult>;
}

export interface ChesscomClientOptions {
	baseUrl?: string;
	userAgent?: string;
	fetch?: typeof fetch;
}

/** The side `username` played in a Game. */
export function colourOf(game: ImportedGame, username: string): Colour {
	const u = username.toLowerCase();
	if (game.white === u) return "white";
	if (game.black === u) return "black";
	throw new Error(`${username} did not play Game ${game.id}`);
}

const side = z.object({
	username: z.string(),
	rating: z.number(),
	result: z.string(),
});

const rawGame = z.object({
	uuid: z.string().min(1),
	url: z.string(),
	pgn: z.string(),
	time_control: z.string(),
	end_time: z.number(),
	time_class: z.string(),
	rules: z.string(),
	initial_setup: z.string().optional(),
	white: side,
	black: side,
});

const monthBody = z.object({ games: z.array(z.unknown()) });
const archivesBody = z.object({ archives: z.array(z.string()) });

/** One archive entry as an ImportedGame, or why it is dropped. */
export function parseGame(
	raw: unknown,
): { game: ImportedGame } | { id: string; reason: DropReason } {
	const parsed = rawGame.safeParse(raw);
	if (!parsed.success) {
		const id = (raw as { uuid?: unknown } | null)?.uuid;
		return { id: typeof id === "string" ? id : "", reason: "unparsable" };
	}
	const g = parsed.data;
	if (g.rules !== "chess") return { id: g.uuid, reason: "variant" };
	if (g.time_class === "bullet") return { id: g.uuid, reason: "bullet" };
	if (g.time_class !== "blitz" && g.time_class !== "rapid")
		return { id: g.uuid, reason: "daily" };
	if (
		(g.initial_setup !== undefined && g.initial_setup !== STANDARD_START) ||
		/^\[SetUp "1"\]/m.test(g.pgn)
	)
		return { id: g.uuid, reason: "custom_start" };
	let line: ReturnType<typeof parsePgn>;
	try {
		line = parsePgn(g.pgn);
	} catch {
		return { id: g.uuid, reason: "unparsable" };
	}
	return {
		game: {
			id: g.uuid,
			url: g.url,
			white: g.white.username.toLowerCase(),
			black: g.black.username.toLowerCase(),
			whiteRating: g.white.rating,
			blackRating: g.black.rating,
			timeClass: g.time_class,
			timeControl: g.time_control,
			endTime: new Date(g.end_time * 1000),
			whiteResult: g.white.result,
			blackResult: g.black.result,
			moves: line.moves,
			clocksCs: line.clocksCs,
			pgn: g.pgn,
		},
	};
}

type Answer =
	| { kind: "ok"; status: number; etag: string | null; body: unknown }
	| { kind: "not_modified" }
	| { kind: "not_found" }
	| { kind: "busy"; error: ChesscomBusy };

export function createChesscomClient(
	db: Db,
	opts: ChesscomClientOptions = {},
): ChesscomClient {
	const baseUrl = (opts.baseUrl ?? chesscomBaseUrl()).replace(/\/+$/, "");
	const userAgent = opts.userAgent ?? chesscomUserAgent();
	const doFetch = opts.fetch ?? fetch;

	/** One GET under the advisory lock, with the backoff state read and written in the same transaction. */
	async function get(
		path: string,
		etag: string | null = null,
	): Promise<Answer> {
		return db.transaction(async (tx) => {
			await tx.execute(sql`select pg_advisory_xact_lock(${CHESSCOM_LOCK_KEY})`);
			const [state] = (await tx.execute(sql`
				select delayed_until, backoff_s, last_status, now() as now
				from import_status where id = 1
			`)) as unknown as {
				delayed_until: Date | string | null;
				backoff_s: number;
				last_status: number | null;
				now: Date | string;
			}[];
			if (!state) throw new Error("import_status row is missing");
			const now = new Date(state.now);
			const delayedUntil =
				state.delayed_until === null ? null : new Date(state.delayed_until);
			if (delayedUntil !== null && delayedUntil > now)
				return {
					kind: "busy",
					error: new ChesscomBusy(state.last_status ?? 0, delayedUntil),
				};

			let status: number;
			let response: Response | null = null;
			try {
				response = await doFetch(`${baseUrl}${path}`, {
					headers: {
						"User-Agent": userAgent,
						Accept: "application/json",
						...(etag ? { "If-None-Match": etag } : {}),
					},
					signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
				});
				status = response.status;
			} catch {
				status = 0;
			}
			chesscomRequests.inc({
				status: status === 0 ? "network" : String(status),
			});

			// Anything but the answers the client understands backs off, so an
			// unexpected refusal (403 from the CDN) cannot be retried every minute.
			// 410 is per URL, so it is an answer for that URL alone, like 404.
			if (
				response === null ||
				(status !== 200 && status !== 304 && status !== 404 && status !== 410)
			) {
				const backoff =
					state.backoff_s > 0
						? Math.min(state.backoff_s * 2, MAX_BACKOFF_S)
						: MIN_BACKOFF_S;
				const retryAt = new Date(now.getTime() + backoff * 1000);
				await tx.execute(sql`
					update import_status
					set backoff_s = ${backoff}, delayed_until = ${retryAt.toISOString()}::timestamptz,
						last_status = ${status}, updated_at = now()
					where id = 1
				`);
				await response?.body?.cancel();
				return { kind: "busy", error: new ChesscomBusy(status, retryAt) };
			}

			if (state.backoff_s !== 0 || delayedUntil !== null)
				await tx.execute(sql`
					update import_status
					set backoff_s = 0, delayed_until = null, last_status = ${status}, updated_at = now()
					where id = 1
				`);
			if (status === 304) return { kind: "not_modified" };
			if (status === 404 || status === 410) {
				await response.body?.cancel();
				return { kind: "not_found" };
			}
			return {
				kind: "ok",
				status,
				etag: response.headers.get("etag"),
				body: await response.json(),
			};
		});
	}

	async function answer(path: string, etag: string | null = null) {
		const a = await get(path, etag);
		if (a.kind === "busy") throw a.error;
		return a;
	}

	const player = (username: string) =>
		`/pub/player/${encodeURIComponent(username.toLowerCase())}`;

	return {
		async checkUsername(username) {
			const a = await answer(player(username));
			return a.kind === "ok" ? "exists" : "not_found";
		},

		async archives(username) {
			const a = await answer(`${player(username)}/games/archives`);
			if (a.kind !== "ok") return [];
			const months = archivesBody
				.parse(a.body)
				.archives.map((url) => /(\d{4})\/(\d{2})\/?$/.exec(url))
				.filter((m) => m !== null)
				.map((m) => `${m[1]}/${m[2]}`);
			return [...new Set(months)].sort();
		},

		async month(username, month, etag) {
			if (!/^\d{4}\/\d{2}$/.test(month))
				throw new Error(`month must be YYYY/MM (got "${month}")`);
			const a = await answer(`${player(username)}/games/${month}`, etag);
			if (a.kind === "not_modified") return { kind: "unchanged" };
			if (a.kind === "not_found")
				return { kind: "games", games: [], dropped: [], etag: null };
			const games: ImportedGame[] = [];
			const dropped: { id: string; reason: DropReason }[] = [];
			for (const raw of monthBody.parse(a.body).games) {
				const result = parseGame(raw);
				if ("game" in result) games.push(result.game);
				else dropped.push(result);
			}
			return { kind: "games", games, dropped, etag: a.etag };
		},
	};
}
