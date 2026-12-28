/**
 * The e2e stack, run by Playwright's webServer with Bun: a migrated throwaway
 * database (TEST_DATABASE_URL), the mock Authentik, the fake chess.com on
 * E2E_CHESSCOM_PORT (scripts/fake-chesscom.ts, the generated players in
 * test/fixtures/chesscom), the built server on E2E_PORT, the built jobs
 * entrypoint and the fake engine (scripts/fake-engine.ts), all on the same
 * database, and a control API on E2E_CONTROL_PORT that the specs (which run
 * under Node) use to drive the mock and read the database.
 */
import { resolve } from "node:path";
import { startMockAuthentik } from "@viktorbarzin/auth/testing";
import { migratedTestDatabase } from "@viktorbarzin/pg/testing";

import { makeGame } from "../scripts/make-chesscom-fixtures";
import { app } from "../src/app.config";

const APP_DIR = resolve(import.meta.dir, "..");
const adminUrl = process.env.TEST_DATABASE_URL;
if (!adminUrl)
	throw new Error("TEST_DATABASE_URL must point at a Postgres for e2e");
const port = Number(process.env.E2E_PORT);
const controlPort = Number(process.env.E2E_CONTROL_PORT);
const chesscomPort = Number(process.env.E2E_CHESSCOM_PORT);
const origin = `http://127.0.0.1:${port}`;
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

const server = Bun.spawn(
	[process.execPath, resolve(APP_DIR, ".output/server/index.mjs")],
	{
		cwd: APP_DIR,
		env: {
			...inherited,
			NODE_ENV: "test",
			HOST: "127.0.0.1",
			PORT: String(port),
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
const children = { fakeChesscom, server, jobs, engine };

async function waitFor(url: string): Promise<void> {
	for (let i = 0; i < 100; i++) {
		try {
			if ((await fetch(url)).ok) return;
		} catch {}
		await Bun.sleep(100);
	}
	throw new Error(`${url} never answered`);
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
