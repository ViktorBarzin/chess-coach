/**
 * The SyncTransport over HTTP (contracts/sync-api.md). Same-origin cookies
 * carry the session; the browser's Origin header passes the CSRF check.
 * Every failure becomes a TransportResult, never a throw, so the engine
 * decides what to keep.
 */
import type {
	PullQuery,
	PullResponse,
	PushInvalid,
	PushResponse,
	PuzzlesRequest,
	PuzzlesResponse,
	SyncTransport,
	TransportResult,
} from "#/lib/sync-types";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

async function call<T>(
	fetchFn: Fetch,
	url: string,
	body?: unknown,
): Promise<TransportResult<T>> {
	let res: Response;
	try {
		res = await fetchFn(url, {
			method: body === undefined ? "GET" : "POST",
			credentials: "same-origin",
			cache: "no-store",
			headers:
				body === undefined
					? { accept: "application/json" }
					: { accept: "application/json", "content-type": "application/json" },
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
	} catch {
		// fetch rejects only when no response arrived.
		return { kind: "offline" };
	}
	if (res.ok) {
		try {
			return { kind: "ok", value: (await res.json()) as T };
		} catch {
			// The body was cut off on the way.
			return { kind: "offline" };
		}
	}
	if (res.status === 401) return { kind: "unauthorized" };
	if (res.status === 409) return { kind: "upgrade" };
	if (res.status === 400) {
		const parsed = (await res
			.json()
			.catch(() => null)) as Partial<PushInvalid> | null;
		if (Array.isArray(parsed?.invalid)) {
			return { kind: "invalid", invalid: parsed.invalid };
		}
	}
	return { kind: "error", status: res.status };
}

export function httpTransport(
	fetchFn: Fetch = (input, init) => fetch(input, init),
): SyncTransport {
	return {
		push: (entries) =>
			call<PushResponse>(fetchFn, "/api/sync/push", { entries }),
		pull(q: PullQuery) {
			const params = new URLSearchParams({
				cursor: String(q.cursor),
				limit: String(q.limit),
			});
			if (q.passXmin !== undefined) params.set("passXmin", String(q.passXmin));
			if (q.after !== undefined) params.set("after", String(q.after));
			return call<PullResponse>(fetchFn, `/api/sync/pull?${params}`);
		},
		puzzles: (r: PuzzlesRequest) =>
			call<PuzzlesResponse>(fetchFn, "/api/sync/puzzles", r),
	};
}
