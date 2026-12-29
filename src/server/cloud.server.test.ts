/**
 * The built server in cloud mode (`bun run build` first) with a real Postgres
 * (TEST_DATABASE_URL), on a nano database (connection limit 2): identity
 * from the edge's headers only with the edge secret, sign-in through the
 * edge's links, no access-request pages, realtime off and a pool of one.
 * chess-coach is not on Cloud (ADR 0001); the mode stays covered because the
 * template's auth code still ships it.
 *
 * Every page is the same client-only shell (TSS_SHELL, spec 004), so what a
 * person sees is decided on the device from the access server functions;
 * the identity checks call those, as the page does.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { type BuiltServer, startBuiltServer } from "@viktorbarzin/auth/testing";
import { migratedTestDatabase } from "@viktorbarzin/pg/testing";
import { SQL } from "bun";

import { app } from "#/app.config";
import type { PageAccess } from "#/server/access.functions";
import { callServerFn, serverFnId } from "#/test/server-fn";

const APP_DIR = resolve(import.meta.dir, "../..");
const ENTRY = resolve(APP_DIR, ".output/server/index.mjs");
const adminUrl = process.env.TEST_DATABASE_URL;
const ready = Boolean(adminUrl) && existsSync(ENTRY);

const SECRET = "cloud-edge-secret-0123456789abcdefghijklmnop";
const PUBLIC_URL = "https://app.example";

let database: Awaited<ReturnType<typeof migratedTestDatabase>>;
let server: BuiltServer;
/** One connection of the test's own, for pg_stat_activity. */
let probe: SQL;

beforeAll(async () => {
	if (!ready) return;
	database = await migratedTestDatabase({
		adminUrl: adminUrl as string,
		migrationsFolder: resolve(APP_DIR, "drizzle"),
		lockKey: app.migrationLockKey,
		prefix: "cloud_test",
	});
	probe = new SQL({ url: database.url, max: 1 });
	server = await startBuiltServer({
		entry: ENTRY,
		cwd: APP_DIR,
		env: {
			DATABASE_URL: database.url,
			CLOUD_EDGE_SECRET: SECRET,
			CLOUD_OWNER_EMAIL: "Owner@Example.com",
			CLOUD_PUBLIC_URL: PUBLIC_URL,
			CLOUD_ACCESS: "public",
			CLOUD_DATABASE_CONNECTION_LIMIT: "2",
			// Must not matter in cloud mode.
			DEV_USER: "dev",
		},
	});
}, 60_000);

afterAll(async () => {
	if (!ready) return;
	await server?.stop();
	await probe?.close();
	await database?.drop();
});

const OWNER = {
	"x-cloud-user-id": "owner-sub",
	"x-cloud-user-email": "owner@example.com",
	"x-cloud-user-username": "owner",
};
const GUEST = {
	"x-cloud-user-id": "guest-sub",
	"x-cloud-user-email": "guest@example.com",
};
const EDGE = { "x-cloud-edge-secret": SECRET };

function get(path: string, headers: Record<string, string> = {}) {
	return fetch(`${server.origin}${path}`, { redirect: "manual", headers });
}

/** What getAccessStatus, the check every page starts with, answers. */
async function access(
	headers: Record<string, string>,
	returnTo = "/",
): Promise<PageAccess> {
	const answer = await callServerFn<PageAccess>(
		server.origin,
		serverFnId(APP_DIR, "getAccessStatus"),
		{ method: "GET", data: { returnTo }, headers },
	);
	expect(answer.status).toBe(200);
	return answer.value;
}

/** A server function call from the page, past the CSRF check. */
function fromPage(
	name: string,
	headers: Record<string, string>,
	method: "GET" | "POST" = "GET",
	data?: unknown,
) {
	return callServerFn<unknown>(server.origin, serverFnId(APP_DIR, name), {
		method,
		data,
		headers: {
			...headers,
			origin: PUBLIC_URL,
			"sec-fetch-site": "same-origin",
		},
	});
}

async function errorCode(res: Response): Promise<string> {
	return ((await res.json()) as { error: { code: string } }).error.code;
}

/** The app's connections: everything on the database but the probe. */
async function appConnections(): Promise<{ total: number; listen: number }> {
	const rows = (await probe`
		select query from pg_stat_activity
		where datname = current_database() and pid <> pg_backend_pid()`) as {
		query: string;
	}[];
	return {
		total: rows.length,
		listen: rows.filter((r) => /^listen/i.test(r.query)).length,
	};
}

describe.skipIf(!ready)("the built server in cloud mode", () => {
	test("the edge's headers sign the visitor in on the home page", async () => {
		const res = await get("/", { ...OWNER, ...EDGE });
		expect(res.status).toBe(200);
		const status = await access({ ...OWNER, ...EDGE });
		expect(status.signedIn).toBe(true);
		expect(status.member).toBe(true);
		expect(status.username).toBe("owner");
	});

	test("identity headers without the edge secret, or with a wrong one, are anonymous", async () => {
		for (const headers of [
			OWNER,
			{ ...OWNER, "x-cloud-edge-secret": `${SECRET.slice(0, -1)}x` },
			{ ...OWNER, "x-cloud-edge-secret": "short" },
		]) {
			const res = await get("/", headers);
			expect(res.status).toBe(200);
			const status = await access(headers);
			expect(status.signedIn).toBe(false);
			expect(status.username).toBeNull();
		}
	});

	test("the home page shows a signed-out visitor the edge's sign-in link, with 200", async () => {
		// A public App's edge passes anonymous requests through, so the home
		// page answers them itself (parity check P01: 200 on /). The landing
		// page renders on the device from these two answers.
		const res = await get("/", EDGE);
		expect(res.status).toBe(200);
		expect((await access(EDGE)).signedIn).toBe(false);
		const links = await fromPage("getSignInLinks", EDGE);
		expect(links.status).toBe(200);
		expect((links.value as { page: string }).page).toBe("/oauth2/start?rd=%2F");
	});

	test("the app's own sign-in route forwards to the edge too", async () => {
		const res = await get("/api/auth/start?return=%2Fadmin", EDGE);
		expect(res.status).toBe(302);
		expect(res.headers.get("location")).toBe("/oauth2/start?rd=%2Fadmin");
	});

	test("a signed-in visitor sees the home page with a sign-out link", async () => {
		const res = await get("/", { ...GUEST, ...EDGE });
		expect(res.status).toBe(200);
		const status = await access({ ...GUEST, ...EDGE });
		expect(status.signedIn).toBe(true);
		expect(status.username).toBe("guest@example.com");
		expect(status.signOutUrl).toBe("/oauth2/sign_out?rd=%2F");
	});

	test("the pending and access-request pages redirect away", async () => {
		// Both pages' loaders redirect on `cloud`, on the device: the server
		// answers them with the shell.
		for (const [path, headers] of [
			["/pending", GUEST],
			["/admin/requests", OWNER],
		] as const) {
			expect((await get(path, { ...headers, ...EDGE })).status).toBe(200);
			expect((await access({ ...headers, ...EDGE }, path)).cloud).toBe(true);
		}
		// And there is nothing to request or approve on Cloud.
		const requests = await fromPage("listAccessRequests", {
			...OWNER,
			...EDGE,
		});
		expect(requests.status).toBe(200);
		expect(requests.value).toEqual([]);
	});

	test("the admin page is the owner's, matched without case", async () => {
		const owner = await fromPage("getAdminOverview", { ...OWNER, ...EDGE });
		expect(owner.status).toBe(200);
		expect(owner.value).toEqual({ username: "owner", pendingRequests: null });
		const guest = await fromPage("getAdminOverview", { ...GUEST, ...EDGE });
		// A server function that throws answers with the error, as the page
		// shows it.
		expect(guest.value).toBeUndefined();
		expect(String((guest.error as Error)?.message ?? guest.error)).toContain(
			"admins only",
		);
	});

	test("a cross-origin POST with identity headers is refused", async () => {
		const attempts: Record<string, string>[] = [
			{ origin: "https://evil.example" },
			{ "sec-fetch-site": "cross-site" },
			{ origin: "https://evil.example", authorization: "Bearer eyJ.x.y" },
			{},
		];
		for (const headers of attempts) {
			const res = await fetch(`${server.origin}/_serverFn/anything`, {
				method: "POST",
				headers: { ...OWNER, ...EDGE, ...headers },
			});
			expect(res.status).toBe(403);
			expect(await errorCode(res)).toBe("forbidden");
		}
	});

	test("a same-origin POST from the public URL gets past the CSRF check", async () => {
		const res = await fetch(`${server.origin}/_serverFn/anything`, {
			method: "POST",
			headers: { ...OWNER, ...EDGE, origin: PUBLIC_URL },
		});
		expect(res.status).not.toBe(403);
	});

	test("realtime is off on a nano database: no LISTEN, /api/events is 404", async () => {
		const res = await get("/api/events", {
			...OWNER,
			...EDGE,
			"sec-fetch-site": "same-origin",
		});
		expect(res.status).toBe(404);
		await Bun.sleep(300);
		expect((await appConnections()).listen).toBe(0);
	});

	test("the pool holds one connection under concurrent requests", async () => {
		// The pages no longer touch the database on the server; the server
		// functions behind them do.
		const opened = await fromPage("openApp", { ...OWNER, ...EDGE }, "POST", {
			timeZone: "UTC",
		});
		expect(opened.status).toBe(200);
		const results = await Promise.all(
			Array.from({ length: 8 }, () =>
				fromPage("getBackfill", { ...OWNER, ...EDGE }),
			),
		);
		expect(results.map((r) => r.status)).toEqual(Array(8).fill(200));
		expect((await appConnections()).total).toBeLessThanOrEqual(1);
	});
});
