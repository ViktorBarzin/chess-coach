/**
 * The e2e stack, run by Playwright's webServer with Bun: a migrated throwaway
 * database (TEST_DATABASE_URL), the mock Authentik, the fake chess.com on
 * E2E_CHESSCOM_PORT (scripts/fake-chesscom.ts, the generated players in
 * test/fixtures/chesscom), the fake lichess explorer on E2E_EXPLORER_PORT
 * (scripts/fake-explorer.ts), the built server behind an HTTPS front on
 * E2E_PORT, the built jobs
 * entrypoint and the fake engine (scripts/fake-engine.ts), all on the same
 * database, and a control API on E2E_CONTROL_PORT that the specs (which run
 * under Node) use to drive the mock and read the database.
 *
 * The app is served over HTTPS, as in production, with a self-signed
 * certificate made at start: `@viktorbarzin/auth` sets every sign-in cookie
 * Secure, and WebKit drops Secure cookies on plain http even on 127.0.0.1,
 * so the iPhone Safari project could not sign in over http.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { startMockAuthentik } from "@viktorbarzin/auth/testing";
import { migratedTestDatabase } from "@viktorbarzin/pg/testing";
import { drizzle } from "drizzle-orm/bun-sql";

import { makeGame } from "../scripts/make-chesscom-fixtures";
import { seedCombinationPlayer } from "../scripts/seed-combination";
import { seedOfflinePlayer } from "../scripts/seed-offline";
import { app } from "../src/app.config";
import type { Candidate } from "../src/domain/types";
import * as schema from "../src/server/db/schema.server";
import { combinationViews } from "../src/server/drills.server";
import { importPuzzles } from "../src/server/puzzles.server";

const APP_DIR = resolve(import.meta.dir, "..");
const adminUrl = process.env.TEST_DATABASE_URL;
if (!adminUrl)
	throw new Error("TEST_DATABASE_URL must point at a Postgres for e2e");
const port = Number(process.env.E2E_PORT);
const controlPort = Number(process.env.E2E_CONTROL_PORT);
const chesscomPort = Number(process.env.E2E_CHESSCOM_PORT);
const explorerPort = Number(process.env.E2E_EXPLORER_PORT);
const explorerUrl = `http://127.0.0.1:${explorerPort}`;
const origin = `https://127.0.0.1:${port}`;
/** The built server's own plain-http port, reached only through the front. */
const appPort = freePort();
const chesscomUrl = `http://127.0.0.1:${chesscomPort}`;
/** Per job; slow enough that a 40-Game Backfill is visibly in progress. */
const engineMs = process.env.E2E_ENGINE_MS ?? "200";

const database = await migratedTestDatabase({
	adminUrl,
	migrationsFolder: resolve(APP_DIR, "drizzle"),
	lockKey: app.migrationLockKey,
	prefix: "e2e_test",
});
const mock = await startMockAuthentik({
	clientId: app.slug,
	usersGroup: app.usersGroup,
});
mock.addUser({ username: "guest", email: null, groups: ["Public Guests"] });

// This stack runs the Authentik mode: no Cloud variables from the shell.
const inherited: Record<string, string | undefined> = { ...process.env };
for (const key of Object.keys(inherited))
	if (key.startsWith("CLOUD_")) delete inherited[key];
const fakeChesscom = Bun.spawn(
	[
		process.execPath,
		resolve(APP_DIR, "scripts/fake-chesscom.ts"),
		"--port",
		String(chesscomPort),
	],
	{ cwd: APP_DIR, env: inherited, stdout: "inherit", stderr: "inherit" },
);
await waitFor(`${chesscomUrl}/_control/requests`);
const fakeExplorer = Bun.spawn(
	[
		process.execPath,
		resolve(APP_DIR, "scripts/fake-explorer.ts"),
		"--port",
		String(explorerPort),
		"--token",
		"e2e-token",
	],
	{ cwd: APP_DIR, env: inherited, stdout: "inherit", stderr: "inherit" },
);
await waitFor(`${explorerUrl}/requests`);

const server = Bun.spawn(
	[process.execPath, resolve(APP_DIR, ".output/server/index.mjs")],
	{
		cwd: APP_DIR,
		env: {
			...inherited,
			NODE_ENV: "test",
			HOST: "127.0.0.1",
			PORT: String(appPort),
			METRICS_PORT: "0",
			PUBLIC_ORIGINS: origin,
			DATABASE_URL: database.url,
			OIDC_DISCOVERY_URL: mock.discoveryUrl,
			OIDC_CLIENT_ID: mock.clientId,
			OIDC_CLIENT_SECRET: mock.clientSecret,
			BETTER_AUTH_SECRET: "e2e-secret-0123456789abcdef0123456789abcdef",
			AUTHENTIK_API_URL: mock.apiUrl,
			AUTHENTIK_READER_TOKEN: mock.readerToken,
			AUTHENTIK_APPROVER_TOKEN: mock.approverToken,
			SIGNUP_MODE: "open",
			CHESSCOM_BASE_URL: chesscomUrl,
		},
		stdout: "inherit",
		stderr: "inherit",
	},
);

const workerEnv = {
	...inherited,
	NODE_ENV: "test",
	METRICS_PORT: "0",
	DATABASE_URL: database.url,
	CHESSCOM_BASE_URL: chesscomUrl,
	// The jobs pod imports puzzles when the table is empty; here that is the
	// hand-made fixture, never the 1 GB lichess download.
	PUZZLES_URL: `file://${resolve(APP_DIR, "e2e/fixtures/puzzles.csv")}`,
	// The fake explorer, never lichess (spec 003).
	EXPLORER_BASE_URL: explorerUrl,
	LICHESS_TOKEN: "e2e-token",
};
const jobs = Bun.spawn(
	[process.execPath, resolve(APP_DIR, ".output/entrypoints/jobs.js")],
	{ cwd: APP_DIR, env: workerEnv, stdout: "inherit", stderr: "inherit" },
);
const engine = Bun.spawn(
	[process.execPath, resolve(APP_DIR, "scripts/fake-engine.ts")],
	{
		cwd: APP_DIR,
		env: { ...workerEnv, FAKE_ENGINE_MS: engineMs },
		stdout: "inherit",
		stderr: "inherit",
	},
);
const children = { fakeChesscom, fakeExplorer, server, jobs, engine };

function freePort(): number {
	const probe = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch: () => new Response(),
	});
	const free = probe.port;
	probe.stop(true);
	if (free === undefined) throw new Error("no free port");
	return free;
}

/** A self-signed certificate for 127.0.0.1, valid for a day. */
function selfSignedCert(): { cert: string; key: string } {
	const dir = mkdtempSync(join(tmpdir(), "chess-coach-e2e-tls-"));
	const made = Bun.spawnSync([
		"openssl",
		"req",
		"-x509",
		"-newkey",
		"ec",
		"-pkeyopt",
		"ec_paramgen_curve:prime256v1",
		"-nodes",
		"-days",
		"1",
		"-subj",
		"/CN=127.0.0.1",
		"-addext",
		"subjectAltName=IP:127.0.0.1",
		"-keyout",
		join(dir, "key.pem"),
		"-out",
		join(dir, "cert.pem"),
	]);
	if (!made.success) throw new Error(`openssl failed: ${made.stderr}`);
	return {
		cert: readFileSync(join(dir, "cert.pem"), "utf8"),
		key: readFileSync(join(dir, "key.pem"), "utf8"),
	};
}

/**
 * The HTTPS front on E2E_PORT: each request goes to the built server as it
 * came, and its answer comes back untouched (no decompression, no redirect
 * following, streams such as SSE kept open).
 */
const front = Bun.serve({
	hostname: "127.0.0.1",
	port,
	tls: selfSignedCert(),
	idleTimeout: 0,
	async fetch(request) {
		const url = new URL(request.url);
		const headers = new Headers(request.headers);
		headers.set("x-forwarded-proto", "https");
		headers.set("x-forwarded-host", url.host);
		try {
			return await fetch(
				`http://127.0.0.1:${appPort}${url.pathname}${url.search}`,
				{
					method: request.method,
					headers,
					body: request.body,
					redirect: "manual",
					decompress: false,
					signal: request.signal,
				},
			);
		} catch (err) {
			return new Response(`front: ${err}`, { status: 502 });
		}
	},
});

async function waitFor(url: string): Promise<void> {
	for (let i = 0; i < 100; i++) {
		try {
			if ((await fetch(url)).ok) return;
		} catch {}
		await Bun.sleep(100);
	}
	throw new Error(`${url} never answered`);
}

/**
 * One Game two years old for `username` on the fake chess.com, so a check
 * of a seeded Player answers 200 and imports nothing.
 */
function addOldGame(username: string): Promise<Response> {
	const old = makeGame({
		seed: Number(BigInt(Bun.hash(`${username}:old`)) % 1_000_000n),
		white: username,
		black: "Rival0",
		endTime: new Date(Date.now() - 730 * 86400_000),
	});
	return fetch(`${chesscomUrl}/_control/add-game`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ username, game: old }),
	});
}

async function listenPid(): Promise<number | null> {
	const rows = await database.client`
		select pid from pg_stat_activity
		where datname = current_database() and query ilike ${`listen%${app.realtimeChannel}%`}`;
	return (rows[0] as { pid: number } | undefined)?.pid ?? null;
}

const control = Bun.serve({
	hostname: "127.0.0.1",
	port: controlPort,
	// Seeding a 300-Game Player takes minutes; Bun's default closes a
	// connection idle for 10 s.
	idleTimeout: 0,
	async fetch(request) {
		const { pathname } = new URL(request.url);
		const body =
			request.method === "POST"
				? ((await request.json()) as Record<string, unknown>)
				: {};
		if (pathname === "/user") {
			const user = mock.addUser({
				username: String(body.username),
				groups: (body.groups as string[] | undefined) ?? [],
			});
			return Response.json({ uid: user.uid });
		}
		if (pathname === "/login-as") {
			mock.session = null;
			mock.loginAs = String(body.username);
			return Response.json({ ok: true });
		}
		if (pathname === "/kill-listen") {
			const pid = await listenPid();
			if (pid === null) return new Response("no LISTEN", { status: 409 });
			await database.client`select pg_terminate_backend(${pid})`;
			return Response.json({ pid });
		}
		if (pathname === "/listen-pid")
			return Response.json({ pid: await listenPid() });
		if (pathname === "/analysed-order") {
			// The Games of a username in the order their Analysis finished.
			const username = String(body.username).toLowerCase();
			const rows = await database.client`
				select g.id, g.end_time as "endTime", a.finished_at as "finishedAt"
				from analysis a join game g on g.id = a.game_id
				where a.state = 'done'
				  and (lower(g.white) = ${username} or lower(g.black) = ${username})
				order by a.finished_at, g.end_time desc`;
			return Response.json(
				rows.map((r: { id: string; endTime: Date; finishedAt: Date }) => ({
					id: r.id,
					endTime: new Date(r.endTime).toISOString(),
					finishedAt: new Date(r.finishedAt).toISOString(),
				})),
			);
		}
		if (pathname === "/chesscom-player") {
			// A new chess.com player on the fake: `count` Games, blitz and rapid
			// in turn, one every 31 hours back from now, so they span several
			// weeks and two archive months.
			const username = String(body.username);
			const count = Number(body.count);
			const now = Date.now();
			for (let i = 0; i < count; i++) {
				const opponent = `Rival${i % 7}`;
				const game = makeGame({
					seed: Number(BigInt(Bun.hash(`${username}:${i}`)) % 1_000_000n),
					white: i % 2 === 0 ? username : opponent,
					black: i % 2 === 0 ? opponent : username,
					endTime: new Date(now - (i + 1) * 31 * 3600_000),
					timeClass: i % 3 === 2 ? "rapid" : "blitz",
				});
				const res = await fetch(`${chesscomUrl}/_control/add-game`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ username, game }),
				});
				if (!res.ok) return new Response("add-game failed", { status: 502 });
			}
			return Response.json({ username, count });
		}
		if (pathname === "/seed-offline-player") {
			// A Player after a full Backfill (scripts/seed-offline.ts). The
			// username gets one Game two years old on the fake chess.com, so a
			// check of it answers 200 and imports nothing.
			const username = String(body.username).toLowerCase();
			const res = await addOldGame(username);
			if (!res.ok) return new Response("add-game failed", { status: 502 });
			const db = drizzle({ client: database.client, schema }) as never;
			return slowJson(
				seedOfflinePlayer(db, {
					playerId: String(body.playerId),
					username,
					games: Number(body.games ?? 300),
					mistakesPerGame: Number(body.mistakesPerGame ?? 4),
					focus: (body.focus as Candidate | null | undefined) ?? null,
					answers: Number(body.answers ?? 0),
					puzzles: body.puzzles !== false,
				}),
			);
		}
		if (pathname === "/seed-combination-player") {
			// A Player whose Drills are copies of the Combination fixture
			// (scripts/seed-combination.ts), with the fake chess.com set up as
			// for /seed-offline-player: a check imports nothing.
			const username = String(body.username).toLowerCase();
			const res = await addOldGame(username);
			if (!res.ok) return new Response("add-game failed", { status: 502 });
			const db = drizzle({ client: database.client, schema }) as never;
			return slowJson(
				seedCombinationPlayer(db, {
					playerId: String(body.playerId),
					username,
					copies: Number(body.copies ?? 4),
					focus: (body.focus as Candidate | null | undefined) ?? null,
				}),
			);
		}
		if (pathname === "/combination") {
			// The Combination checks the server holds for a Mistake Drill, or null.
			const match = /^m:(.+):(\d+)$/.exec(String(body.drillId));
			if (!match) return new Response("not a Mistake Drill", { status: 400 });
			const [, gameId, ply] = match as unknown as [string, string, string];
			const db = drizzle({ client: database.client, schema }) as never;
			const views = await combinationViews(db, [{ gameId, ply: Number(ply) }]);
			return Response.json(views.get(`${gameId}:${ply}`) ?? null);
		}
		if (pathname === "/new-chesscom-game") {
			// A Game the Player just finished on chess.com, and their last check
			// moved two days back, so the every-minute cron checks the username
			// and the real import, engine and derive bring it in.
			const username = String(body.username).toLowerCase();
			const game = makeGame({
				seed: Number(
					BigInt(Bun.hash(`${username}:${Date.now()}`)) % 1_000_000n,
				),
				white: username,
				black: "Rival3",
				endTime: new Date(Date.now() - 60_000),
				plies: 60,
			});
			const res = await fetch(`${chesscomUrl}/_control/add-game`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ username, game }),
			});
			if (!res.ok) return new Response("add-game failed", { status: 502 });
			await database.client`
				update linked_account set last_check_at = now() - interval '2 days'
				where player_id = ${String(body.playerId)} and username = ${username}`;
			return Response.json({ url: game.url });
		}
		if (pathname === "/player-games") {
			// A Player's Games with how each came in and whether it is Analysed.
			const rows = await database.client`
				select pg.game_id as "gameId", pg.source, a.state
				from player_game pg left join analysis a on a.game_id = pg.game_id
				where pg.player_id = ${String(body.playerId)}
				order by pg.game_id`;
			return Response.json(rows);
		}
		if (pathname === "/log-count") {
			// A Player's log_entry rows: how many, of which kind, and their ids.
			const rows = (await database.client`
				select id::text as id, kind from log_entry
				where player_id = ${String(body.playerId)} order by seq`) as {
				id: string;
				kind: string;
			}[];
			const byKind: Record<string, number> = {};
			for (const r of rows) byKind[r.kind] = (byKind[r.kind] ?? 0) + 1;
			return Response.json({
				count: rows.length,
				byKind,
				ids: rows.map((r) => r.id),
			});
		}
		if (pathname === "/import-puzzles") {
			// A lichess puzzle CSV (e2e/fixtures/puzzles.csv), through the real import.
			const file = resolve(APP_DIR, String(body.file));
			const db = drizzle({ client: database.client, schema }) as never;
			return Response.json(await importPuzzles(db, Bun.file(file).stream()));
		}
		if (pathname === "/set-setting") {
			// A setting log entry, as the Settings and Focus pages write one.
			const db = drizzle({ client: database.client, schema });
			await db.insert(schema.logEntry).values({
				id: crypto.randomUUID(),
				playerId: String(body.playerId),
				kind: "setting",
				madeAt: new Date(),
				deviceId: "e2e",
				payload: { key: String(body.key), value: body.value ?? null },
			});
			return Response.json({ ok: true });
		}
		if (pathname === "/engine") {
			// Hold the fake engine still, so no Game finishes Analysis until resumed.
			engine.kill(body.paused ? "SIGSTOP" : "SIGCONT");
			return Response.json({ paused: Boolean(body.paused) });
		}
		if (pathname === "/mistake") {
			// A Mistake as a Drill shows it, with the engine's line from the
			// position and the stored score of every legal move there.
			const rows = await database.client`
				select m.fen, m.colour, m.played, m.best, g.url,
				  coalesce(p.pv, '{}') as pv,
				  coalesce((
				    select json_agg(json_build_object('uci', e.uci, 'cp', e.cp, 'mate', e.mate) order by e.uci)
				    from move_eval e
				    where e.game_id = m.game_id and e.ply = m.ply
				  ), '[]'::json) as "moveEvals"
				from mistake m
				join game g on g.id = m.game_id
				left join position_eval p on p.game_id = m.game_id and p.ply = m.ply
				where m.game_id = ${String(body.gameId)} and m.ply = ${Number(body.ply)}`;
			const row = rows[0];
			if (!row) return new Response("no such Mistake", { status: 404 });
			return Response.json(row);
		}
		if (pathname === "/explorer-requests") {
			// The requests the fake explorer received, oldest first.
			return fetch(`${explorerUrl}/requests`);
		}
		if (pathname === "/explorer-refuse") {
			// The next `count` explorer requests answer `status`.
			return fetch(`${explorerUrl}/refuse`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ status: body.status, count: body.count }),
			});
		}
		if (pathname === "/answer") {
			// One Answer log entry, so a Drill (an Opening Drill) is due.
			const db = drizzle({ client: database.client, schema });
			const grade = String(body.grade) as "again" | "hard" | "good";
			await db.insert(schema.logEntry).values({
				id: crypto.randomUUID(),
				playerId: String(body.player),
				kind: "answer",
				madeAt: new Date(String(body.madeAt)),
				deviceId: "e2e",
				payload: {
					drillId: String(body.drillId),
					moves: [],
					ms: 1000,
					solved: grade !== "again",
					grade,
					rule: "none",
				},
			});
			return Response.json({ ok: true });
		}
		if (pathname === "/repertoire-base") {
			// A Player's repertoire_base rows.
			const url = new URL(request.url);
			const player = url.searchParams.get("player") ?? String(body.player);
			const rows = await database.client`
				select colour, tree, built_at as "builtAt", inputs_hash as "inputsHash", seq::float8 as seq
				from repertoire_base where player_id = ${player} order by colour`;
			return Response.json(rows);
		}
		if (pathname === "/ratings") {
			// A username's rating after each imported Game, oldest first.
			const username = String(body.username).toLowerCase();
			const rows = await database.client`
				select g.time_class as "timeClass",
				  case when lower(g.white) = ${username} then g.white_rating else g.black_rating end as rating
				from game g
				where lower(g.white) = ${username} or lower(g.black) = ${username}
				order by g.end_time`;
			return Response.json(rows);
		}
		return new Response("not found", { status: 404 });
	},
});

let stopping = false;
async function stop() {
	if (stopping) return;
	stopping = true;
	const all = Object.values(children);
	for (const child of all) child.kill("SIGTERM");
	await Promise.race([
		Promise.all(all.map((child) => child.exited)),
		Bun.sleep(3_000),
	]);
	for (const child of all) child.kill(9);
	await control.stop(true);
	await front.stop(true);
	await mock.stop();
	await database.drop();
	process.exit(0);
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
for (const [name, child] of Object.entries(children))
	void child.exited.then((code) => {
		if (!stopping) {
			console.error(`${name} exited with ${code}`);
			void stop();
		}
	});

/**
 * A JSON answer to work that can outlast the test runner's fetch, which
 * gives up after 300 s without headers or without a body chunk (seeding 300
 * Games on a loaded machine). Headers go at once, a space every 5 s keeps
 * the body alive, and JSON.parse skips the spaces. A failure arrives as
 * `{controlError}`, which `call` in fixtures.ts throws.
 */
function slowJson(work: Promise<unknown>): Response {
	const text = new TextEncoder();
	let tick: ReturnType<typeof setInterval> | undefined;
	let gone = false;
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			tick = setInterval(() => controller.enqueue(text.encode(" ")), 5_000);
			const end = (value: unknown) => {
				clearInterval(tick);
				if (gone) return;
				controller.enqueue(text.encode(JSON.stringify(value)));
				controller.close();
			};
			work.then(end, (error: unknown) => end({ controlError: String(error) }));
		},
		// The runner hung up: stop writing to a closed stream.
		cancel() {
			gone = true;
			clearInterval(tick);
		},
	});
	return new Response(body, {
		headers: { "content-type": "application/json" },
	});
}
