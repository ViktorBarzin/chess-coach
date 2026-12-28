/**
 * A fake chess.com Published-Data API for tests and local runs, serving the
 * generated players in test/fixtures/chesscom/ (make-chesscom-fixtures.ts).
 *
 *   bun scripts/fake-chesscom.ts --port 3199 [--fixtures test/fixtures/chesscom]
 *
 * Serves /pub/player/{u}, /pub/player/{u}/games/archives and
 * /pub/player/{u}/games/{YYYY}/{MM}, with weak ETags and 304 on a matching
 * If-None-Match; 404 for unknown players. Every request is recorded with its
 * start and end, so tests can prove requests never overlapped. Control:
 *
 * - POST /_control/add-game {username, game}: add a Game to its month.
 * - POST /_control/fail {status, count}: answer the next `count` API
 *   requests with `status`.
 * - GET /_control/requests: the recorded requests.
 * - POST /_control/reset: drop added Games, failures and recorded requests.
 */
import { readdirSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { parseArgs } from "node:util";

import {
	type ChesscomGame,
	DEFAULT_FIXTURES_DIR,
	type FixturePlayer,
	monthOf,
} from "./make-chesscom-fixtures";

export interface RecordedRequest {
	method: string;
	path: string;
	ifNoneMatch: string | null;
	userAgent: string | null;
	accept: string | null;
	status: number;
	/** ms since the epoch, from performance.timeOrigin + performance.now(). */
	startedAt: number;
	endedAt: number;
}

export interface FakeChesscomOptions {
	port?: number;
	fixturesDir?: string;
	/** Wait this long before answering each API request, so overlaps show. */
	delayMs?: number;
}

export interface FakeChesscom {
	url: string;
	stop(): Promise<void>;
	/** Requests to the API, oldest first (control requests are not recorded). */
	requests(): RecordedRequest[];
	/** The most API requests that were ever in flight at once. */
	maxInFlight(): number;
	addGame(username: string, game: ChesscomGame): void;
	fail(status: number, count: number): void;
	reset(): void;
}

function loadFixtures(dir: string): Map<string, FixturePlayer> {
	const players = new Map<string, FixturePlayer>();
	for (const file of readdirSync(dir)) {
		if (!file.endsWith(".json")) continue;
		const player = JSON.parse(
			readFileSync(resolve(dir, file), "utf8"),
		) as FixturePlayer;
		players.set(basename(file, ".json").toLowerCase(), player);
	}
	return players;
}

/** A weak ETag over the body, like chess.com's `W/"..."`. */
function weakEtag(body: string): string {
	return `W/"${Bun.hash(body).toString(16)}"`;
}

const now = () => performance.timeOrigin + performance.now();

export async function startFakeChesscom(
	opts: FakeChesscomOptions = {},
): Promise<FakeChesscom> {
	const base = loadFixtures(opts.fixturesDir ?? DEFAULT_FIXTURES_DIR);
	let added = new Map<string, ChesscomGame[]>();
	let failures: { status: number; count: number } = { status: 0, count: 0 };
	let recorded: RecordedRequest[] = [];
	let inFlight = 0;
	let maxInFlight = 0;
	const delayMs = opts.delayMs ?? 0;

	function monthGames(username: string, month: string): ChesscomGame[] {
		const games = [
			...(base.get(username)?.months[month] ?? []),
			...(added.get(username) ?? []).filter(
				(g) => monthOf(new Date(g.end_time * 1000)) === month,
			),
		];
		return games.sort((a, b) => a.end_time - b.end_time);
	}

	function archiveMonths(username: string): string[] {
		const months = new Set(Object.keys(base.get(username)?.months ?? {}));
		for (const g of added.get(username) ?? [])
			months.add(monthOf(new Date(g.end_time * 1000)));
		return [...months].sort();
	}

	function json(req: Request, body: unknown, cacheSeconds: number): Response {
		const text = JSON.stringify(body);
		const etag = weakEtag(text);
		const headers = {
			etag,
			"cache-control": `public, max-age=${cacheSeconds}`,
			"content-type": "application/json",
		};
		if (req.headers.get("if-none-match") === etag)
			return new Response(null, { status: 304, headers });
		return new Response(text, { status: 200, headers });
	}

	function api(req: Request, url: URL, origin: string): Response {
		if (failures.count > 0) {
			failures.count--;
			return Response.json(
				{ code: 0, message: "fake failure" },
				{ status: failures.status },
			);
		}
		const m =
			/^\/pub\/player\/([^/]+)(?:\/games\/(?:(archives)|(\d{4})\/(\d{2})))?\/?$/.exec(
				url.pathname,
			);
		if (!m) return Response.json({ message: "not found" }, { status: 404 });
		const username = decodeURIComponent(m[1] ?? "").toLowerCase();
		const player = base.get(username);
		if (!player && !added.has(username))
			return Response.json(
				{ code: 0, message: `User "${username}" not found.` },
				{ status: 404 },
			);
		if (m[2])
			return json(
				req,
				{
					archives: archiveMonths(username).map(
						(month) => `${origin}/pub/player/${username}/games/${month}`,
					),
				},
				60,
			);
		if (m[3] && m[4])
			return json(req, { games: monthGames(username, `${m[3]}/${m[4]}`) }, 5);
		return json(req, player?.profile ?? { username }, 5);
	}

	async function control(req: Request, url: URL): Promise<Response> {
		const route = `${req.method} ${url.pathname}`;
		if (route === "GET /_control/requests") return Response.json(recorded);
		if (route === "POST /_control/reset") {
			reset();
			return Response.json({ ok: true });
		}
		if (route === "POST /_control/add-game") {
			const body = (await req.json()) as {
				username: string;
				game: ChesscomGame;
			};
			addGame(body.username, body.game);
			return Response.json({ ok: true });
		}
		if (route === "POST /_control/fail") {
			const body = (await req.json()) as { status: number; count: number };
			fail(body.status, body.count);
			return Response.json({ ok: true });
		}
		return Response.json({ message: "unknown control" }, { status: 404 });
	}

	function addGame(username: string, game: ChesscomGame): void {
		const key = username.toLowerCase();
		added.set(key, [...(added.get(key) ?? []), game]);
	}

	function fail(status: number, count: number): void {
		failures = { status, count };
	}

	function reset(): void {
		added = new Map();
		failures = { status: 0, count: 0 };
		recorded = [];
		maxInFlight = inFlight;
	}

	const server = Bun.serve({
		port: opts.port ?? 0,
		hostname: "127.0.0.1",
		async fetch(req) {
			const url = new URL(req.url);
			if (url.pathname.startsWith("/_control/")) return control(req, url);
			const startedAt = now();
			inFlight++;
			maxInFlight = Math.max(maxInFlight, inFlight);
			try {
				if (delayMs > 0) await Bun.sleep(delayMs);
				const response = api(req, url, url.origin);
				recorded.push({
					method: req.method,
					path: url.pathname,
					ifNoneMatch: req.headers.get("if-none-match"),
					userAgent: req.headers.get("user-agent"),
					accept: req.headers.get("accept"),
					status: response.status,
					startedAt,
					endedAt: now(),
				});
				return response;
			} finally {
				inFlight--;
			}
		},
	});

	return {
		url: `http://127.0.0.1:${server.port}`,
		stop: () => server.stop(true),
		requests: () => [...recorded],
		maxInFlight: () => maxInFlight,
		addGame,
		fail,
		reset,
	};
}

if (import.meta.main) {
	const { values } = parseArgs({
		options: {
			port: { type: "string", default: "3199" },
			fixtures: { type: "string", default: DEFAULT_FIXTURES_DIR },
		},
	});
	const fake = await startFakeChesscom({
		port: Number(values.port),
		fixturesDir: resolve(values.fixtures ?? DEFAULT_FIXTURES_DIR),
	});
	console.log(`fake chess.com on ${fake.url}`);
}
