/**
 * Measures the lichess opening explorer's request limit once
 * (`explorer.measured-limit`, plan 003 "Explorer client"). Not run by the
 * build or the tests: run it by hand, once, with the app's token.
 *
 *   LICHESS_TOKEN=... bun scripts/measure-explorer-limit.ts [--base-url URL]
 *
 * It sends at most 200 requests, one at a time, on a built-in list of 200
 * opening positions (the 10 most common first moves for White, each with
 * Black's 20 replies). The pace grows in 10 steps of 20 requests, from 3 s
 * between request starts down to 100 ms. It stops at the first 401, 403 or
 * 429, and at any other failure, since a failure says nothing about the
 * pace. It prints the fastest step that finished with no refusal, and the
 * SQL that sets `explorer.min_interval_ms` to it with a 1.5x margin, so a
 * week of requests stays under 1% refused (`outcome.explorer-polite`).
 *
 * --base-url points it at the fake explorer (scripts/fake-explorer.ts) to
 * try the script without asking lichess.
 */
import { parseArgs } from "node:util";
import { Chess } from "chess.js";

import type { PositionKey } from "#/domain/repertoire-types";
import { explorerBaseUrl, lichessToken } from "#/server/env.server";
import { fetchExplorer } from "#/server/explorer.server";

/** Milliseconds between request starts, slowest first; 20 requests each. */
export const STEPS_MS = [3000, 2000, 1500, 1000, 750, 500, 350, 250, 150, 100];
export const PER_STEP = 20;
export const MARGIN = 1.5;

const FIRST_MOVES = [
	"e2e4",
	"d2d4",
	"g1f3",
	"c2c4",
	"g2g3",
	"b2b3",
	"f2f4",
	"b1c3",
	"e2e3",
	"d2d3",
];

function play(chess: Chess, uci: string): void {
	chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4) });
}

/** The 200 positions after one move each: White's 10 first moves times Black's 20 replies. */
export function openingPositions(): PositionKey[] {
	const keys: PositionKey[] = [];
	for (const first of FIRST_MOVES) {
		const chess = new Chess();
		play(chess, first);
		const replies = chess
			.moves({ verbose: true })
			.map((m) => `${m.from}${m.to}`)
			.sort();
		for (const reply of replies) {
			const next = new Chess(chess.fen());
			play(next, reply);
			keys.push(next.fen().split(" ").slice(0, 4).join(" "));
		}
	}
	return keys;
}

export interface Measurement {
	sent: number;
	/** The fastest step that finished with no refusal, or null when the first did not. */
	fastestSafeMs: number | null;
	stoppedBy: string | null;
}

/** One run: each step at its pace until a step ends in a refusal or the list ends. */
export async function measure(opts: {
	fetchFn: typeof fetch;
	baseUrl: string;
	token: string;
	sleep: (ms: number) => Promise<void>;
	now: () => number;
	report?: (line: string) => void;
}): Promise<Measurement> {
	const positions = openingPositions();
	const report = opts.report ?? (() => {});
	let sent = 0;
	let fastestSafeMs: number | null = null;
	let lastStart: number | null = null;
	for (const pace of STEPS_MS) {
		for (let i = 0; i < PER_STEP; i++) {
			const positionKey = positions[sent];
			if (positionKey === undefined)
				return { sent, fastestSafeMs, stoppedBy: null };
			if (lastStart !== null) {
				const wait = lastStart + pace - opts.now();
				if (wait > 0) await opts.sleep(wait);
			}
			lastStart = opts.now();
			const result = await fetchExplorer(opts.fetchFn, {
				baseUrl: opts.baseUrl,
				token: opts.token,
				positionKey,
				band: 1600,
			});
			sent += 1;
			if (result.status !== "ok") {
				const why =
					result.status === "refused" ? `HTTP ${result.code}` : result.message;
				report(`request ${sent} at ${pace} ms: ${why}; stopping`);
				return { sent, fastestSafeMs, stoppedBy: why };
			}
		}
		fastestSafeMs = pace;
		report(`${PER_STEP} requests at ${pace} ms apart: no refusal`);
	}
	return { sent, fastestSafeMs, stoppedBy: null };
}

/** The SQL that sets the pace, with the margin. */
export function settingSql(fastestSafeMs: number): string {
	const ms = Math.ceil(fastestSafeMs * MARGIN);
	return `UPDATE app_setting SET value = '${ms}'::jsonb WHERE key = 'explorer.min_interval_ms';`;
}

if (import.meta.main) {
	const { values } = parseArgs({
		options: { "base-url": { type: "string" } },
	});
	const token = lichessToken();
	if (token === null) {
		console.error("LICHESS_TOKEN (or LICHESS_TOKEN_FILE) is not set");
		process.exit(2);
	}
	const baseUrl = (values["base-url"] ?? explorerBaseUrl()).replace(/\/+$/, "");
	console.log(
		`measuring ${baseUrl}: at most ${STEPS_MS.length * PER_STEP} requests`,
	);
	const result = await measure({
		fetchFn: fetch,
		baseUrl,
		token,
		sleep: (ms) => Bun.sleep(ms),
		now: () => Date.now(),
		report: (line) => console.log(line),
	});
	console.log(`sent ${result.sent} requests`);
	if (result.fastestSafeMs === null) {
		console.log(
			`no step finished without a refusal${result.stoppedBy ? ` (${result.stoppedBy})` : ""}; keep explorer.min_interval_ms above ${STEPS_MS[0]} ms`,
		);
		process.exit(1);
	}
	console.log(
		`fastest pace with no refusal: ${result.fastestSafeMs} ms between requests`,
	);
	console.log(
		`set it with a ${MARGIN}x margin:\n${settingSql(result.fastestSafeMs)}`,
	);
}
