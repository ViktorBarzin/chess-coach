import { describe, expect, test } from "bun:test";
import { httpTransport } from "./transport";

type Call = { url: string; init: RequestInit | undefined };

function fake(respond: (url: string) => Response | Promise<Response>) {
	const calls: Call[] = [];
	const fetchFn = async (url: string, init?: RequestInit) => {
		calls.push({ url, init });
		return respond(url);
	};
	return { calls, transport: httpTransport(fetchFn) };
}

const json = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});

describe("httpTransport", () => {
	test("004 push posts the entries as JSON with same-origin credentials and returns the stored ids", async () => {
		const { calls, transport } = fake(() => json(200, { stored: ["a"] }));
		const r = await transport.push([]);
		expect(r).toEqual({ kind: "ok", value: { stored: ["a"] } });
		expect(calls[0]?.url).toBe("/api/sync/push");
		expect(calls[0]?.init?.method).toBe("POST");
		expect(calls[0]?.init?.credentials).toBe("same-origin");
		expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ entries: [] });
	});

	test("004 pull sends the cursor and, while a pass pages, passXmin and after", async () => {
		const { calls, transport } = fake(() =>
			json(200, {
				changes: [],
				entries: [],
				cursor: 0,
				head: 0,
				more: false,
				pass: null,
			}),
		);
		await transport.pull({ cursor: 5, limit: 2000 });
		await transport.pull({ cursor: 5, limit: 2000, passXmin: 9, after: 7 });
		expect(calls[0]?.url).toBe("/api/sync/pull?cursor=5&limit=2000");
		expect(calls[1]?.url).toBe(
			"/api/sync/pull?cursor=5&limit=2000&passXmin=9&after=7",
		);
		expect(calls[1]?.init?.method).toBe("GET");
	});

	test("004 puzzles posts the request", async () => {
		const { calls, transport } = fake(() =>
			json(200, { puzzles: [], exhausted: true }),
		);
		const r = await transport.puzzles({
			candidate: "endgame",
			need: 3,
			have: ["p:1"],
		});
		expect(r).toEqual({ kind: "ok", value: { puzzles: [], exhausted: true } });
		expect(calls[0]?.url).toBe("/api/sync/puzzles");
		expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
			candidate: "endgame",
			need: 3,
			have: ["p:1"],
		});
	});

	test("004 maps 400, 401, 409, other statuses and a network error to results", async () => {
		const invalid = [{ id: "x", reason: "bad" }];
		expect(await fake(() => json(400, { invalid })).transport.push([])).toEqual(
			{ kind: "invalid", invalid },
		);
		expect(
			await fake(() => json(400, { error: "x" })).transport.pull({
				cursor: 0,
				limit: 1,
			}),
		).toEqual({ kind: "error", status: 400 });
		expect(await fake(() => json(401, {})).transport.push([])).toEqual({
			kind: "unauthorized",
		});
		expect(
			await fake(() => json(409, { upgrade: true })).transport.push([]),
		).toEqual({ kind: "upgrade" });
		expect(await fake(() => json(503, {})).transport.push([])).toEqual({
			kind: "error",
			status: 503,
		});
		expect(
			await fake(() => {
				throw new TypeError("Failed to fetch");
			}).transport.push([]),
		).toEqual({ kind: "offline" });
		expect(
			await fake(
				() => new Response('{"stored":[', { status: 200 }),
			).transport.push([]),
		).toEqual({ kind: "offline" });
	});
});
