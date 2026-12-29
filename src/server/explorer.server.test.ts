import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type ErrorRecord, onErrorRecord } from "@viktorbarzin/log";
import { getRegistry } from "@viktorbarzin/metrics";
import { Chess } from "chess.js";
import { and, eq, sql } from "drizzle-orm";

import type { Band, PositionKey } from "#/domain/repertoire-types";
import { explorerCache, repertoireBase } from "#/server/db/schema.server";

import {
	cachedExplorerAnswers,
	ExplorerGate,
	type ExplorerIo,
	fetchExplorer,
	freshExplorerAnswers,
	parseExplorerBody,
	runExplorerJob,
} from "./explorer.server";
import {
	openTestDb,
	recordingDeps,
	seedPlayer,
	type TestDb,
	testDatabaseUrl,
} from "./jobs/testing.server";

const FIXTURE = resolve(
	import.meta.dir,
	"../../test/fixtures/explorer/italian-game.body.json",
);
const AFTER_E4: PositionKey =
	"rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -";
const BAND: Band = 1600;
const DAY = 24 * 60 * 60 * 1000;

function fixtureBody(): unknown {
	return JSON.parse(readFileSync(FIXTURE, "utf8"));
}

/** A fetch that answers from a list of statuses and records each request. */
function fakeFetch(statuses: number[], body: unknown = fixtureBody()) {
	const requests: Request[] = [];
	const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init);
		requests.push(request);
		const status = statuses.shift() ?? 200;
		return status === 200
			? Response.json(body)
			: new Response("refused", { status });
	}) as typeof fetch;
	return { fn, requests };
}

/** A clock that moves only when the job sleeps or the test advances it. */
function fakeClock(start: Date) {
	let t = start.getTime();
	const sleeps: number[] = [];
	return {
		now: () => new Date(t),
		advance: (ms: number) => {
			t += ms;
		},
		sleep: async (ms: number) => {
			sleeps.push(ms);
			t += ms;
		},
		sleeps,
	};
}

function counterValue(status: string): number {
	const metric = getRegistry().getSingleMetric(
		"chess_coach_explorer_responses_total",
	) as unknown as {
		hashMap?: Record<string, { value: number; labels: { status?: string } }>;
	};
	return Object.values(metric?.hashMap ?? {})
		.filter((v) => v.labels.status === status)
		.reduce((sum, v) => sum + v.value, 0);
}

describe("lichess explorer answers", () => {
	test("003 US1.5 repertoire.opponent-replies: the documented body parses to totals and per-move game counts, castling as the king's move", () => {
		const answer = parseExplorerBody(fixtureBody());
		expect(answer.total).toBe(52310 + 4870 + 46120);
		expect(answer.moves).toEqual([
			{ uci: "e1g1", games: 21400 + 2010 + 19050 },
			{ uci: "c2c3", games: 15200 + 1420 + 13110 },
			{ uci: "d2d3", games: 9800 + 980 + 9010 },
			{ uci: "b2b4", games: 3100 + 210 + 2700 },
			{ uci: "b1c3", games: 1900 + 160 + 1650 },
		]);
	});

	test("003 US1.5 explorer.server-token: a body in another shape is refused", () => {
		expect(() => parseExplorerBody({ white: 1, moves: [] })).toThrow();
		expect(() =>
			parseExplorerBody({
				white: 1,
				draws: 0,
				black: 0,
				moves: [{ uci: "zz99", white: 1, draws: 0, black: 0 }],
			}),
		).toThrow();
	});

	test("003 US1.5 explorer.server-token: one GET to /lichess with the app's token, blitz and rapid, the band and the one above", async () => {
		const fake = fakeFetch([200]);
		const result = await fetchExplorer(fake.fn, {
			baseUrl: "https://explorer.example",
			token: "app-token",
			positionKey: AFTER_E4,
			band: BAND,
		});
		expect(result.status).toBe("ok");
		expect(fake.requests).toHaveLength(1);
		const request = fake.requests[0] as Request;
		const url = new URL(request.url);
		expect(request.method).toBe("GET");
		expect(`${url.origin}${url.pathname}`).toBe(
			"https://explorer.example/lichess",
		);
		expect(Object.fromEntries(url.searchParams)).toEqual({
			variant: "standard",
			speeds: "blitz,rapid",
			ratings: "1600,1800",
			fen: `${AFTER_E4} 0 1`,
		});
		expect(request.headers.get("authorization")).toBe("Bearer app-token");
		expect(request.headers.get("user-agent")).toContain("chess-coach");
	});

	test("003 US1.5 explorer.one-at-a-time: 401, 403 and 429 are refusals with their code, other failures errors", async () => {
		const opts = {
			baseUrl: "https://explorer.example",
			token: "t",
			positionKey: AFTER_E4,
			band: BAND,
		};
		for (const code of [401, 403, 429] as const)
			expect(await fetchExplorer(fakeFetch([code]).fn, opts)).toEqual({
				status: "refused",
				code,
			});
		expect((await fetchExplorer(fakeFetch([500]).fn, opts)).status).toBe(
			"error",
		);
		const throwing = (async () => {
			throw new Error("connection reset");
		}) as unknown as typeof fetch;
		expect(await fetchExplorer(throwing, opts)).toMatchObject({
			status: "error",
			message: expect.stringContaining("connection reset"),
		});
		expect(
			(await fetchExplorer(fakeFetch([200], { nope: true }).fn, opts)).status,
		).toBe("error");
	});
});

describe.skipIf(!testDatabaseUrl)("the explorer job", () => {
	let t: TestDb;
	beforeAll(async () => {
		t = await openTestDb("cc_explorer");
	});
	afterAll(async () => {
		await t?.database.drop();
	});

	/** Distinct legal positions after 1 move each, so cache rows never collide between tests. */
	const keys = (() => {
		const out: PositionKey[] = [];
		const start = new Chess();
		for (const first of start.moves({ verbose: true })) {
			const after = new Chess(first.after);
			for (const reply of after.moves({ verbose: true }))
				out.push(reply.after.split(" ").slice(0, 4).join(" "));
		}
		return out;
	})();
	let n = 0;
	function freshKey(): PositionKey {
		const key = keys[n++];
		if (!key) throw new Error("no more test positions");
		return key;
	}

	function io(
		fetchFn: typeof fetch,
		clock: ReturnType<typeof fakeClock>,
		opts: { token?: string | null; gate?: ExplorerGate } = {},
	): ExplorerIo {
		return {
			fetch: fetchFn,
			token: () => (opts.token === undefined ? "app-token" : opts.token),
			baseUrl: () => "https://explorer.example",
			sleep: clock.sleep,
			gate: opts.gate ?? new ExplorerGate(),
		};
	}

	async function cached(key: PositionKey) {
		return t.db
			.select()
			.from(explorerCache)
			.where(
				and(eq(explorerCache.positionKey, key), eq(explorerCache.band, BAND)),
			);
	}

	test("003 US1.5 explorer.cached: a 200 answer is kept and the Player's build is queued 30 s later", async () => {
		const clock = fakeClock(new Date("2026-12-01T10:00:00Z"));
		const deps = recordingDeps(t.db, clock.now);
		const fake = fakeFetch([200]);
		const key = freshKey();
		const before = counterValue("200");

		await runExplorerJob(
			deps,
			{ positionKey: key, band: BAND, playerId: "p-1" },
			io(fake.fn, clock),
		);

		expect(fake.requests).toHaveLength(1);
		const [row] = await cached(key);
		expect(row?.body).toEqual(parseExplorerBody(fixtureBody()));
		expect(row?.fetchedAt.toISOString()).toBe("2026-12-01T10:00:00.000Z");
		expect(deps.sent).toEqual([
			{
				queue: "repertoire-build",
				data: { playerId: "p-1", reason: "needs" },
				opts: {
					singletonKey: "repertoire:p-1",
					startAfter: new Date("2026-12-01T10:00:30Z"),
				},
			},
		]);
		expect(counterValue("200")).toBe(before + 1);
	});

	test("003 US1.5 explorer.cached: the answer builds every Player whose tree holds the position, not only the one whose send queued the job", async () => {
		const clock = fakeClock(new Date("2026-12-01T10:00:00Z"));
		const deps = recordingDeps(t.db, clock.now);
		const key = freshKey();
		const a = await seedPlayer(t.db);
		const b = await seedPlayer(t.db);
		const other = await seedPlayer(t.db);
		const tree = (nodes: PositionKey[]) => ({
			colour: "white" as const,
			builtAt: "2026-12-01T09:00:00.000Z",
			seq: 0,
			explorer: "used" as const,
			nodes: Object.fromEntries(nodes.map((k) => [k, {}])),
		});
		await t.db.insert(repertoireBase).values(
			[
				{ playerId: a.playerId, nodes: [key] },
				{ playerId: b.playerId, nodes: [key] },
				{ playerId: other.playerId, nodes: [freshKey()] },
			].map((r) => ({
				playerId: r.playerId,
				colour: "white" as const,
				tree: tree(r.nodes) as never,
				builtAt: new Date("2026-12-01T09:00:00Z"),
				inputsHash: "h",
			})),
		);

		await runExplorerJob(
			deps,
			{ positionKey: key, band: BAND, playerId: a.playerId },
			io(fakeFetch([200]).fn, clock),
		);

		expect(
			deps.sent.map((s) => (s.data as { playerId: string }).playerId).sort(),
		).toEqual([a.playerId, b.playerId].sort());
	});

	test("003 US1.5 explorer.cached: an answer is reused for 30 days and asked again after", async () => {
		const start = new Date("2026-12-01T10:00:00Z");
		const clock = fakeClock(start);
		const deps = recordingDeps(t.db, clock.now);
		const fake = fakeFetch([200, 200]);
		const gate = new ExplorerGate();
		const key = freshKey();
		const data = { positionKey: key, band: BAND, playerId: "p-2" };

		await runExplorerJob(deps, data, io(fake.fn, clock, { gate }));
		clock.advance(29 * DAY);
		expect(
			Object.keys(await freshExplorerAnswers(t.db, [key], BAND, clock.now())),
		).toEqual([key]);
		await runExplorerJob(deps, data, io(fake.fn, clock, { gate }));
		expect(fake.requests).toHaveLength(1);

		clock.advance(1 * DAY + 1000);
		expect(await freshExplorerAnswers(t.db, [key], BAND, clock.now())).toEqual(
			{},
		);
		await runExplorerJob(deps, data, io(fake.fn, clock, { gate }));
		expect(fake.requests).toHaveLength(2);
		const [row] = await cached(key);
		expect(row?.fetchedAt.getTime()).toBe(clock.now().getTime());
	});

	test("003 US1.5 explorer.cached: fresh answers are per band and only for the keys asked", async () => {
		const now = new Date("2026-12-01T10:00:00Z");
		const [a, b] = [freshKey(), freshKey()];
		const answer = { total: 10, moves: [{ uci: "e7e5", games: 10 }] };
		await t.db.insert(explorerCache).values([
			{ positionKey: a, band: BAND, body: answer, fetchedAt: now },
			{ positionKey: b, band: 1800, body: answer, fetchedAt: now },
		]);
		expect(await freshExplorerAnswers(t.db, [a, b], BAND, now)).toEqual({
			[a]: answer,
		});
		expect(await freshExplorerAnswers(t.db, [], BAND, now)).toEqual({});
	});

	test("003 US4.2 explorer.cached: a position with no answer at the Player's new band builds from the nearest band's answer, marked for refresh", async () => {
		const now = new Date("2026-12-01T10:00:00Z");
		const key = freshKey();
		const near = { total: 10, moves: [{ uci: "e7e5", games: 10 }] };
		const far = { total: 5, moves: [{ uci: "c7c5", games: 5 }] };
		await t.db.insert(explorerCache).values([
			{ positionKey: key, band: 1600, body: near, fetchedAt: now },
			{ positionKey: key, band: 1000, body: far, fetchedAt: now },
		]);
		expect(await cachedExplorerAnswers(t.db, [key], 1800, now)).toEqual({
			[key]: { answer: near, fresh: false },
		});
		expect(await cachedExplorerAnswers(t.db, [key], 1000, now)).toEqual({
			[key]: { answer: far, fresh: true },
		});
	});

	test("003 US1.5 explorer.one-at-a-time outcome.explorer-polite: a 429 pauses the explorer 60 s, doubling, re-sends the job with no second request, and is counted by status", async () => {
		const clock = fakeClock(new Date("2026-12-01T10:00:00Z"));
		const deps = recordingDeps(t.db, clock.now);
		const fake = fakeFetch([429, 429, 200]);
		const gate = new ExplorerGate();
		const key = freshKey();
		const data = { positionKey: key, band: BAND, playerId: "p-3" };
		const before = counterValue("429");

		await runExplorerJob(deps, data, io(fake.fn, clock, { gate }));
		expect(fake.requests).toHaveLength(1);
		expect(deps.sent).toEqual([
			{
				queue: "explorer",
				data,
				opts: { startAfter: new Date("2026-12-01T10:01:00Z") },
			},
		]);
		expect(await cached(key)).toEqual([]);

		// Another job during the pause sends nothing and waits for its end.
		const other = { positionKey: freshKey(), band: BAND, playerId: "p-3" };
		clock.advance(10_000);
		await runExplorerJob(deps, other, io(fake.fn, clock, { gate }));
		expect(fake.requests).toHaveLength(1);
		expect(deps.sent[1]).toEqual({
			queue: "explorer",
			data: other,
			opts: { startAfter: new Date("2026-12-01T10:01:00Z") },
		});

		// After the pause, a second 429 in a row pauses twice as long.
		clock.advance(50_000);
		await runExplorerJob(deps, data, io(fake.fn, clock, { gate }));
		expect(fake.requests).toHaveLength(2);
		expect(deps.sent[2]?.opts?.startAfter).toEqual(
			new Date(clock.now().getTime() + 120_000),
		);

		// A 200 ends the run of refusals: the next 429 pauses 60 s again.
		clock.advance(120_000);
		await runExplorerJob(deps, data, io(fake.fn, clock, { gate }));
		expect(fake.requests).toHaveLength(3);
		expect(await cached(key)).toHaveLength(1);
		expect(counterValue("429")).toBe(before + 2);
	});

	test("003 US1.5 explorer.server-token: a 401 stops: one ERROR line, no re-send, no further request with that token", async () => {
		const clock = fakeClock(new Date("2026-12-01T10:00:00Z"));
		const deps = recordingDeps(t.db, clock.now);
		const fake = fakeFetch([401, 200]);
		const gate = new ExplorerGate();
		const records: ErrorRecord[] = [];
		const off = onErrorRecord((r) => records.push(r));
		try {
			await runExplorerJob(
				deps,
				{ positionKey: freshKey(), band: BAND, playerId: "p-4" },
				io(fake.fn, clock, { gate }),
			);
			clock.advance(60_000);
			await runExplorerJob(
				deps,
				{ positionKey: freshKey(), band: BAND, playerId: "p-4" },
				io(fake.fn, clock, { gate }),
			);
		} finally {
			off();
		}
		expect(fake.requests).toHaveLength(1);
		expect(records).toHaveLength(1);
		expect(records[0]?.message).toContain("401");
		expect(deps.sent).toEqual([]);

		// A new token (Vault rotated it) is tried again.
		const key = freshKey();
		await runExplorerJob(
			deps,
			{ positionKey: key, band: BAND, playerId: "p-4" },
			io(fake.fn, clock, { gate, token: "new-token" }),
		);
		expect(fake.requests).toHaveLength(2);
		expect(await cached(key)).toHaveLength(1);
	});

	test("003 US1.5 explorer.measured-limit: requests start at least explorer.min_interval_ms apart", async () => {
		await t.db.execute(
			sql`update app_setting set value = '2500'::jsonb where key = 'explorer.min_interval_ms'`,
		);
		try {
			const clock = fakeClock(new Date("2026-12-01T10:00:00Z"));
			const deps = recordingDeps(t.db, clock.now);
			const gate = new ExplorerGate();
			const at: number[] = [];
			const fn = (async () => {
				at.push(clock.now().getTime());
				return Response.json(fixtureBody());
			}) as unknown as typeof fetch;
			for (let i = 0; i < 3; i++)
				await runExplorerJob(
					deps,
					{ positionKey: freshKey(), band: BAND, playerId: "p-5" },
					io(fn, clock, { gate }),
				);
			expect(at.slice(1).map((ms, i) => ms - (at[i] ?? 0))).toEqual([
				2500, 2500,
			]);
			// The first request of a process waits for no one.
			expect(clock.sleeps).toEqual([2500, 2500]);
		} finally {
			await t.db.execute(
				sql`update app_setting set value = '1000'::jsonb where key = 'explorer.min_interval_ms'`,
			);
		}
	});

	test("003 US1.5 explorer.server-token: with no lichess token no request is made and nothing is queued", async () => {
		const clock = fakeClock(new Date("2026-12-01T10:00:00Z"));
		const deps = recordingDeps(t.db, clock.now);
		const fake = fakeFetch([200]);
		const key = freshKey();
		await runExplorerJob(
			deps,
			{ positionKey: key, band: BAND, playerId: "p-6" },
			io(fake.fn, clock, { token: null }),
		);
		expect(fake.requests).toHaveLength(0);
		expect(deps.sent).toEqual([]);
		expect(await cached(key)).toEqual([]);
	});
});
