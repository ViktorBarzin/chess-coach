/**
 * A fake lichess opening explorer for tests and local runs. The build never
 * calls the live explorer: tests and the e2e stack talk to this instead.
 *
 *   bun scripts/fake-explorer.ts --port 3198 [--token e2e-token] [--fixtures test/fixtures/explorer]
 *
 * GET /lichess?fen=&ratings=&speeds=&variant= answers 200 with a body in
 * the explorer's shape: `{white, draws, black, moves: [{uci, san, white,
 * draws, black, averageRating}], topGames: [], opening: null}`. The body is
 * test/fixtures/explorer/<sha1 of "fen|ratings">.json when that file
 * exists (a saved answer), else synthetic and deterministic: the first 3
 * legal moves in UCI order with 60%, 30% and 10% of 1,000 games. A request
 * needs `Authorization: Bearer <token>` (any token, or exactly --token when
 * given), else it answers 401. Every request is recorded. Control:
 *
 * - POST /refuse {status, count}: answer the next `count` requests with `status`.
 * - GET /requests: the received requests, oldest first, as {fen, ratings, at, status}.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { Chess } from "chess.js";

export const DEFAULT_EXPLORER_FIXTURES = resolve(
	import.meta.dir,
	"../test/fixtures/explorer",
);

export interface ExplorerMove {
	uci: string;
	san: string;
	white: number;
	draws: number;
	black: number;
	averageRating: number;
}

/** The part of the lichess explorer's answer the app reads, plus what it ignores. */
export interface ExplorerBody {
	white: number;
	draws: number;
	black: number;
	moves: ExplorerMove[];
	topGames: unknown[];
	opening: unknown;
}

export interface ExplorerRequest {
	fen: string;
	ratings: string;
	/** ISO instant the request arrived. */
	at: string;
	status: number;
}

export interface FakeExplorerOptions {
	port?: number;
	/** When set, only this bearer token is accepted. */
	token?: string;
	fixturesDir?: string;
}

export interface FakeExplorer {
	url: string;
	stop(): Promise<void>;
	requests(): ExplorerRequest[];
	refuse(status: number, count: number): void;
}

/** The fixture file name of a request: sha1 of `fen|ratings`, hex. */
export function fixtureName(fen: string, ratings: string): string {
	return `${createHash("sha1").update(`${fen}|${ratings}`).digest("hex")}.json`;
}

const SHARES = [0.6, 0.3, 0.1];
const GAMES = 1000;

/** The synthetic answer: the first 3 legal moves in UCI order, 600, 300 and 100 games. */
export function syntheticBody(fen: string, ratings: string): ExplorerBody {
	const chess = new Chess(fen);
	const legal = chess
		.moves({ verbose: true })
		.map((m) => ({ uci: `${m.from}${m.to}${m.promotion ?? ""}`, san: m.san }))
		.sort((a, b) => (a.uci < b.uci ? -1 : a.uci > b.uci ? 1 : 0))
		.slice(0, SHARES.length);
	const averageRating = Number(ratings.split(",")[0]) || 1500;
	const moves = legal.map((m, i): ExplorerMove => {
		const games = Math.round(GAMES * (SHARES[i] ?? 0));
		const draws = Math.round(games * 0.1);
		const white = Math.round((games - draws) / 2);
		return {
			uci: m.uci,
			san: m.san,
			white,
			draws,
			black: games - draws - white,
			averageRating,
		};
	});
	const sum = (k: "white" | "draws" | "black") =>
		moves.reduce((total, m) => total + m[k], 0);
	return {
		white: sum("white"),
		draws: sum("draws"),
		black: sum("black"),
		moves,
		topGames: [],
		opening: null,
	};
}

export async function startFakeExplorer(
	opts: FakeExplorerOptions = {},
): Promise<FakeExplorer> {
	const fixturesDir = opts.fixturesDir ?? DEFAULT_EXPLORER_FIXTURES;
	const recorded: ExplorerRequest[] = [];
	let refusals = { status: 0, count: 0 };

	function refuse(status: number, count: number): void {
		refusals = { status, count };
	}

	function lichess(req: Request, url: URL): Response {
		const fen = url.searchParams.get("fen") ?? "";
		const ratings = url.searchParams.get("ratings") ?? "";
		const record = (status: number) =>
			recorded.push({ fen, ratings, at: new Date().toISOString(), status });
		const auth = req.headers.get("authorization") ?? "";
		const token = /^Bearer (.+)$/.exec(auth)?.[1];
		if (!token || (opts.token !== undefined && token !== opts.token)) {
			record(401);
			return Response.json({ error: "No such token" }, { status: 401 });
		}
		if (refusals.count > 0) {
			refusals.count--;
			record(refusals.status);
			return new Response("refused by the fake", { status: refusals.status });
		}
		const file = resolve(fixturesDir, fixtureName(fen, ratings));
		let body: unknown;
		try {
			body = existsSync(file)
				? JSON.parse(readFileSync(file, "utf8"))
				: syntheticBody(fen, ratings);
		} catch (err) {
			record(400);
			return Response.json({ error: String(err) }, { status: 400 });
		}
		record(200);
		return Response.json(body);
	}

	const server = Bun.serve({
		port: opts.port ?? 0,
		hostname: "127.0.0.1",
		async fetch(req) {
			const url = new URL(req.url);
			const route = `${req.method} ${url.pathname}`;
			if (route === "GET /lichess") return lichess(req, url);
			if (route === "GET /requests") return Response.json(recorded);
			if (route === "POST /refuse") {
				const body = (await req.json()) as { status: number; count: number };
				refuse(Number(body.status), Number(body.count));
				return Response.json({ ok: true });
			}
			return Response.json({ error: "not found" }, { status: 404 });
		},
	});

	return {
		url: `http://127.0.0.1:${server.port}`,
		stop: async () => {
			await server.stop(true);
		},
		requests: () => [...recorded],
		refuse,
	};
}

if (import.meta.main) {
	const { values } = parseArgs({
		options: {
			port: { type: "string", default: "3198" },
			token: { type: "string" },
			fixtures: { type: "string" },
		},
	});
	const fake = await startFakeExplorer({
		port: Number(values.port),
		...(values.token ? { token: values.token } : {}),
		...(values.fixtures ? { fixturesDir: resolve(values.fixtures) } : {}),
	});
	console.log(`fake explorer on ${fake.url}`);
}
