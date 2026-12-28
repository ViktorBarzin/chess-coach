import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";

import { makeGame, START_FEN } from "../../scripts/make-chesscom-fixtures";
import {
	ChesscomBusy,
	colourOf,
	createChesscomClient,
	parseGame,
} from "./chesscom.server";
import {
	eligible,
	fixture,
	fixtureGames,
	type ImportEnv,
	startImportEnv,
	testDatabaseUrl,
} from "./chesscom.server.testing";
import { importStatus } from "./db/schema.server";

const at = new Date("2026-12-01T10:00:00Z");

describe("chess.com Game parsing", () => {
	test("import.skips-others: bullet, daily, variant, custom-start and broken Games are dropped with a reason", () => {
		const base = { seed: 1, white: "A1x", black: "B2y", endTime: at };
		const reasons = [
			parseGame(makeGame({ ...base, timeClass: "bullet" })),
			parseGame(makeGame({ ...base, timeClass: "daily" })),
			parseGame(makeGame({ ...base, rules: "chess960" })),
			parseGame(makeGame({ ...base, customStart: true })),
			parseGame({ ...makeGame(base), pgn: "1. e4 e5 2. Ke3 Ke6 *" }),
			parseGame({ uuid: "u-1", pgn: 3 }),
		].map((r) => ("reason" in r ? r.reason : "kept"));
		expect(reasons).toEqual([
			"bullet",
			"daily",
			"variant",
			"custom_start",
			"unparsable",
			"unparsable",
		]);
	});

	test("import.one-copy: a kept Game is keyed by chess.com's uuid, with lowercase usernames, UCI moves and clocks", () => {
		const raw = makeGame({
			seed: 3,
			white: "MixedCase",
			black: "Other_1",
			endTime: at,
			timeClass: "rapid",
		});
		const result = parseGame(raw);
		if (!("game" in result)) throw new Error("dropped");
		const g = result.game;
		expect(g).toMatchObject({
			id: raw.uuid,
			url: raw.url,
			white: "mixedcase",
			black: "other_1",
			timeClass: "rapid",
			timeControl: "600",
			endTime: at,
		});
		expect(g.moves.length).toBeGreaterThan(0);
		expect(g.moves.every((m) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m))).toBe(
			true,
		);
		expect(g.clocksCs).toHaveLength(g.moves.length);
		expect(colourOf(g, "MixedCase")).toBe("white");
		expect(colourOf(g, "other_1")).toBe("black");
	});

	test("import.new-games: a Game with no clock times is kept with null clocks", () => {
		const result = parseGame(
			makeGame({
				seed: 9,
				white: "A1x",
				black: "B2y",
				endTime: at,
				noClocks: true,
			}),
		);
		expect("game" in result && result.game.clocksCs).toBeNull();
	});
});

describe("chess.com fixtures", () => {
	test("backfill.scope: the generated fixtures are deterministic and shaped as the spec needs", () => {
		const opts = { seed: 7, white: "A1x", black: "B2y", endTime: at };
		expect(makeGame(opts)).toEqual(makeGame(opts));
		const games = fixtureGames("fixtureplayer");
		expect(eligible(games)).toHaveLength(335);
		expect(Object.keys(fixture("fixtureplayer").months)).toHaveLength(4);
		expect(new Set(games.map((g) => g.end_time)).size).toBe(games.length);
		expect(
			games.filter((g) => g.time_class === "bullet").length,
		).toBeGreaterThan(0);
		expect(
			games.filter((g) => g.time_class === "daily").length,
		).toBeGreaterThan(0);
		expect(games.filter((g) => g.rules === "chess960")).toHaveLength(1);
		expect(
			games.filter((g) => g.rules === "chess" && g.initial_setup !== START_FEN),
		).toHaveLength(1);
		expect(games.filter((g) => !g.pgn.includes("[%clk"))).toHaveLength(1);
		expect(eligible(fixtureGames("smallplayer"))).toHaveLength(40);
		expect(eligible(fixtureGames("emptyplayer"))).toHaveLength(0);
	});
});

describe.skipIf(!testDatabaseUrl)("chess.com client against the fake", () => {
	let env: ImportEnv;
	beforeAll(async () => {
		env = await startImportEnv("cc_client");
	}, 60_000);
	afterAll(async () => {
		await env?.stop();
	});
	beforeEach(async () => {
		await env.clear();
	});

	test("001 US1.4 link.checks-username: 404 is not_found, a known player exists", async () => {
		const client = createChesscomClient(env.db);
		expect(await client.checkUsername("FixturePlayer")).toBe("exists");
		expect(await client.checkUsername("nosuchuser")).toBe("not_found");
		expect(env.fake.requests().map((r) => [r.path, r.status])).toEqual([
			["/pub/player/fixtureplayer", 200],
			["/pub/player/nosuchuser", 404],
		]);
	});

	test("import.conditional-fetch: archives ascend, a month answers 304 to its own tag", async () => {
		const client = createChesscomClient(env.db);
		expect(await client.archives("fixtureplayer")).toEqual([
			"2026/09",
			"2026/10",
			"2026/11",
			"2026/12",
		]);
		const first = await client.month("fixtureplayer", "2026/11", null);
		if (first.kind !== "games") throw new Error("expected games");
		expect(first.games).toHaveLength(80);
		expect(first.dropped.map((d) => d.reason).sort()).toEqual([
			"bullet",
			"bullet",
			"bullet",
			"bullet",
			"bullet",
			"custom_start",
			"variant",
		]);
		expect(first.etag).toMatch(/^W\/"/);
		expect(await client.month("fixtureplayer", "2026/11", first.etag)).toEqual({
			kind: "unchanged",
		});
		expect(await client.month("fixtureplayer", "2027/05", null)).toMatchObject({
			kind: "games",
			games: [],
		});
	});

	test("import.chesscom-polite: a 403 backs off; a 410 reads as not found and delays nobody", async () => {
		const client = createChesscomClient(env.db);
		env.fake.fail(410, 1);
		expect(await client.checkUsername("fixtureplayer")).toBe("not_found");
		const [after410] = await env.db.select().from(importStatus);
		expect(after410).toMatchObject({ backoffS: 0, delayedUntil: null });

		env.fake.fail(403, 1);
		await expect(client.checkUsername("fixtureplayer")).rejects.toBeInstanceOf(
			ChesscomBusy,
		);
		const [row] = await env.db.select().from(importStatus);
		expect(row).toMatchObject({ backoffS: 60, lastStatus: 403 });
		expect(row?.delayedUntil?.getTime() ?? 0).toBeGreaterThan(Date.now());
		// While delayed, no further request goes out.
		await expect(client.checkUsername("fixtureplayer")).rejects.toBeInstanceOf(
			ChesscomBusy,
		);
		expect(env.fake.requests().map((r) => r.status)).toEqual([410, 403]);
	});

	test("import.serial-requests: the fake control endpoints record and fail requests over HTTP", async () => {
		const post = (path: string, body: unknown) =>
			fetch(`${env.fake.url}${path}`, {
				method: "POST",
				body: JSON.stringify(body),
			});
		await post("/_control/fail", { status: 429, count: 1 });
		const busy = await fetch(`${env.fake.url}/pub/player/fixtureplayer`);
		expect(busy.status).toBe(429);
		const g = makeGame({
			seed: 2,
			white: "FixturePlayer",
			black: "Z",
			endTime: at,
		});
		await post("/_control/add-game", { username: "fixtureplayer", game: g });
		const month = (await (
			await fetch(`${env.fake.url}/pub/player/fixtureplayer/games/2026/12`)
		).json()) as { games: { uuid: string }[] };
		expect(month.games.some((x) => x.uuid === g.uuid)).toBe(true);
		const recorded = (await (
			await fetch(`${env.fake.url}/_control/requests`)
		).json()) as { path: string; status: number }[];
		expect(recorded.map((r) => r.status)).toEqual([429, 200]);
		await post("/_control/reset", {});
		expect(env.fake.requests()).toEqual([]);
	});
});
