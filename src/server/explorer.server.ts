/**
 * The lichess opening explorer client (plan 003, "Explorer client"). The
 * `explorer` job fetches one answer with the app's own token
 * (`explorer.server-token`), one request at a time across all Players and
 * at least `explorer.min_interval_ms` apart (`explorer.one-at-a-time`,
 * `explorer.measured-limit`), and caches it for 30 days (`explorer.cached`).
 *
 * Each job makes one attempt. A 429 pauses the explorer for 60 s, doubling
 * on each 429 in a row, and sends the job again for the end of the pause;
 * a 401 or 403 is logged once at ERROR and the token is not used again in
 * this process. The pace and pause live in this module (`ExplorerGate`):
 * the jobs pod is one process and the queue runs one explorer job at a
 * time, so they need no shared store.
 */
import { getLogger } from "@viktorbarzin/log";
import { getRegistry } from "@viktorbarzin/metrics";
import { desc, inArray, sql } from "drizzle-orm";
import { Counter } from "prom-client";
import { z } from "zod";

import { explorerRatings } from "#/domain/repertoire-build";
import {
	type Band,
	EXPLORER_FRESH_DAYS,
	type ExplorerAnswer,
	type PositionKey,
} from "#/domain/repertoire-types";
import { explorerMinIntervalMs } from "#/server/app-settings.server";
import { explorerCache } from "#/server/db/schema.server";
import type { Db, Tx } from "#/server/db.server";
import {
	explorerBaseUrl,
	explorerUserAgent,
	lichessToken,
} from "#/server/env.server";
import type { JobDeps, JobPayloads } from "#/server/jobs/queues.server";

const log = getLogger("chess-coach.explorer");

const REQUEST_TIMEOUT_MS = 30_000;
/** lichess asks for a 1-minute wait after a 429. */
const FIRST_PAUSE_MS = 60_000;
/** The longest pause after a run of 429s. */
const MAX_PAUSE_MS = 60 * 60_000;
/** The Player's build waits this long, so answers arriving together share one build. */
const BUILD_DELAY_MS = 30_000;
const DAY_MS = 24 * 60 * 60 * 1000;

const registry = getRegistry();

/**
 * One explorer response, by HTTP status ("network" when none came back).
 * `outcome.explorer-polite`: refusals (429, 401, 403) stay under 1% a week.
 */
export const explorerResponses: Counter<"status"> =
	(registry.getSingleMetric("chess_coach_explorer_responses_total") as
		| Counter<"status">
		| undefined) ??
	new Counter({
		name: "chess_coach_explorer_responses_total",
		help: "Responses from the lichess opening explorer, by HTTP status.",
		labelNames: ["status"] as const,
		registers: [registry],
	});

const count = z.number().int().nonnegative();
const uci = z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/);

/** The part of the explorer's `/lichess` answer the app reads; other fields are ignored. */
const explorerBody = z.object({
	white: count,
	draws: count,
	black: count,
	moves: z.array(
		z.object({
			uci,
			san: z.string().optional(),
			white: count,
			draws: count,
			black: count,
		}),
	),
});

/**
 * lichess names castling king-to-rook (`e1h1`); the app uses the king's
 * own move (`e1g1`), as chess.js and the Games do.
 */
const KING_TO_ROOK: Record<string, string> = {
	e1h1: "e1g1",
	e1a1: "e1c1",
	e8h8: "e8g8",
	e8a8: "e8c8",
};

/** The explorer's answer as the builder reads it. Throws on any other shape. */
export function parseExplorerBody(body: unknown): ExplorerAnswer {
	const parsed = explorerBody.parse(body);
	return {
		total: parsed.white + parsed.draws + parsed.black,
		moves: parsed.moves.map((m) => ({
			uci: m.san?.startsWith("O-O") ? (KING_TO_ROOK[m.uci] ?? m.uci) : m.uci,
			games: m.white + m.draws + m.black,
		})),
	};
}

export type ExplorerResult =
	| { status: "ok"; answer: ExplorerAnswer }
	| { status: "refused"; code: 401 | 403 | 429 }
	| { status: "error"; message: string };

/** One request to the explorer: blitz and rapid at `band` and the band above. */
export async function fetchExplorer(
	fetchFn: typeof fetch,
	opts: {
		baseUrl: string;
		token: string;
		positionKey: PositionKey;
		band: Band;
	},
): Promise<ExplorerResult> {
	const query = new URLSearchParams({
		variant: "standard",
		speeds: "blitz,rapid",
		ratings: explorerRatings(opts.band).join(","),
		fen: `${opts.positionKey} 0 1`,
	});
	let response: Response;
	try {
		response = await fetchFn(`${opts.baseUrl}/lichess?${query}`, {
			headers: {
				Authorization: `Bearer ${opts.token}`,
				"User-Agent": explorerUserAgent(),
				Accept: "application/json",
			},
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		});
	} catch (err) {
		explorerResponses.inc({ status: "network" });
		return { status: "error", message: `no answer: ${String(err)}` };
	}
	explorerResponses.inc({ status: String(response.status) });
	const code = response.status;
	if (code === 401 || code === 403 || code === 429) {
		await response.body?.cancel();
		return { status: "refused", code };
	}
	if (code !== 200) {
		await response.body?.cancel();
		return { status: "error", message: `HTTP ${code}` };
	}
	try {
		return { status: "ok", answer: parseExplorerBody(await response.json()) };
	} catch (err) {
		return { status: "error", message: `unreadable answer: ${String(err)}` };
	}
}

/**
 * The cached answers for `keys` at `band`, of any age, by position, each
 * with whether it was fetched within the last 30 days (`explorer.cached`).
 * A position with no answer at `band` gets the answer of the nearest band
 * that has one (the higher band on a tie), marked not fresh: when a
 * Player's rating crosses a band, the build keeps its replies and Drills
 * while it asks for the new band's answers, as for an answer past 30 days.
 */
export async function cachedExplorerAnswers(
	db: Db | Tx,
	keys: PositionKey[],
	band: Band,
	now: Date,
): Promise<Record<PositionKey, { answer: ExplorerAnswer; fresh: boolean }>> {
	if (keys.length === 0) return {};
	const since = new Date(now.getTime() - EXPLORER_FRESH_DAYS * DAY_MS);
	const rows = await db
		.selectDistinctOn([explorerCache.positionKey], {
			key: explorerCache.positionKey,
			band: explorerCache.band,
			body: explorerCache.body,
			fetchedAt: explorerCache.fetchedAt,
		})
		.from(explorerCache)
		.where(inArray(explorerCache.positionKey, keys))
		.orderBy(
			explorerCache.positionKey,
			sql`abs(${explorerCache.band} - ${band})`,
			desc(explorerCache.band),
		);
	return Object.fromEntries(
		rows.map((r) => [
			r.key,
			{
				answer: r.body,
				fresh: r.band === band && r.fetchedAt.getTime() > since.getTime(),
			},
		]),
	);
}

/** The answers for `keys` at `band` fetched within the last 30 days, by position. */
export async function freshExplorerAnswers(
	db: Db | Tx,
	keys: PositionKey[],
	band: Band,
	now: Date,
): Promise<Record<PositionKey, ExplorerAnswer>> {
	const cached = await cachedExplorerAnswers(db, keys, band, now);
	return Object.fromEntries(
		Object.entries(cached)
			.filter(([, c]) => c.fresh)
			.map(([k, c]) => [k, c.answer]),
	);
}

/** The process-wide pace and pause of explorer requests. */
export class ExplorerGate {
	/** When the last request started, ms since the epoch. */
	lastRequestAt: number | null = null;
	/** No request before this instant, ms since the epoch. */
	pausedUntil = 0;
	/** The length of the last pause; 0 after an answer. */
	pauseMs = 0;
	/** A token the explorer refused (401 or 403): not sent again. */
	refusedToken: string | null = null;
}

/** What the job reaches outside the database; tests pass fakes. */
export interface ExplorerIo {
	fetch: typeof fetch;
	token: () => string | null;
	baseUrl: () => string;
	sleep: (ms: number) => Promise<void>;
	gate: ExplorerGate;
}

const processGate = new ExplorerGate();

function liveIo(): ExplorerIo {
	return {
		fetch,
		token: lichessToken,
		baseUrl: explorerBaseUrl,
		sleep: (ms) => Bun.sleep(ms),
		gate: processGate,
	};
}

/**
 * Whether the explorer can be asked now: a token is set and was not
 * refused. Without it, trees are built with no new opponent replies.
 */
export function explorerAvailable(io: ExplorerIo = liveIo()): boolean {
	const token = io.token();
	return token !== null && token !== io.gate.refusedToken;
}

/** The `explorer` job: one answer for one position and band, then the build of every Player whose tree holds it. */
export async function runExplorerJob(
	deps: JobDeps,
	data: JobPayloads["explorer"],
	io: ExplorerIo = liveIo(),
): Promise<void> {
	const { gate } = io;
	const token = io.token();
	if (token === null || token === gate.refusedToken) return;
	const fresh = await freshExplorerAnswers(
		deps.db,
		[data.positionKey],
		data.band,
		deps.now(),
	);
	if (fresh[data.positionKey]) return;

	if (gate.pausedUntil > deps.now().getTime()) {
		await deps.send("explorer", data, {
			startAfter: new Date(gate.pausedUntil),
		});
		return;
	}
	const minInterval = await explorerMinIntervalMs(deps.db);
	if (gate.lastRequestAt !== null) {
		const wait = gate.lastRequestAt + minInterval - deps.now().getTime();
		if (wait > 0) await io.sleep(wait);
	}

	gate.lastRequestAt = deps.now().getTime();
	const result = await fetchExplorer(io.fetch, {
		baseUrl: io.baseUrl(),
		token,
		positionKey: data.positionKey,
		band: data.band,
	});
	const fields = {
		"explorer.position_key": data.positionKey,
		"explorer.band": data.band,
	};

	if (result.status === "ok") {
		gate.pauseMs = 0;
		const now = deps.now();
		await deps.db
			.insert(explorerCache)
			.values({
				positionKey: data.positionKey,
				band: data.band,
				body: result.answer,
				fetchedAt: now,
			})
			.onConflictDoUpdate({
				target: [explorerCache.positionKey, explorerCache.band],
				set: { body: sql`excluded.body`, fetchedAt: sql`excluded.fetched_at` },
			});
		// The job's singleton key has no Player, so other Players' sends for
		// this position and band merged into it: build every Player whose
		// tree holds the position, not only the one in the payload.
		const rows = (await deps.db.execute(sql`
			select player_id from repertoire_base
			where tree -> 'nodes' ? ${data.positionKey}
			union
			select ${data.playerId}::varchar
			order by player_id
		`)) as unknown as { player_id: string }[];
		for (const { player_id } of rows)
			await deps.send(
				"repertoire-build",
				{ playerId: player_id, reason: "needs" },
				{
					singletonKey: `repertoire:${player_id}`,
					startAfter: new Date(now.getTime() + BUILD_DELAY_MS),
				},
			);
		return;
	}
	if (result.status === "refused" && result.code === 429) {
		gate.pauseMs =
			gate.pauseMs === 0
				? FIRST_PAUSE_MS
				: Math.min(gate.pauseMs * 2, MAX_PAUSE_MS);
		gate.pausedUntil = deps.now().getTime() + gate.pauseMs;
		log.warn("lichess explorer refused a request (429); pausing", {
			...fields,
			"explorer.pause_ms": gate.pauseMs,
		});
		await deps.send("explorer", data, {
			startAfter: new Date(gate.pausedUntil),
		});
		return;
	}
	if (result.status === "refused") {
		// Someone must replace the token in Vault; until then nothing is sent.
		gate.refusedToken = token;
		log.error(
			`lichess explorer refused the app's token (${result.code}); explorer off until the token changes`,
			fields,
		);
		return;
	}
	// One attempt per run: the next build asks again.
	log.warn(`lichess explorer request failed: ${result.message}`, fields);
}
