import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, waitFor } from "@testing-library/react";
import type { AnswerPayload } from "#/domain/training-types";
import {
	LOG_ENTRY_VERSION,
	type LogEntry,
	PUSH_DELAY_MS,
	SYNC_LOCK,
} from "#/lib/sync-types";
import { FakeServer, type MemoryStore, memoryStore } from "./fakes";
import type { SyncApi } from "./runtime";

// device-store owns openDeviceStore; these tests run against the in-memory
// store with the same contract.
let store: MemoryStore;
mock.module("#/client/store", () => ({
	openDeviceStore: async () => store,
}));
const { SyncProvider, useSync } = await import("./runtime");

let server: FakeServer;
let fetchCalls: string[];
const realFetch = globalThis.fetch;
const realLocks = Object.getOwnPropertyDescriptor(navigator, "locks");
const realStorage = Object.getOwnPropertyDescriptor(navigator, "storage");

function setNavigator(name: string, value: unknown) {
	Object.defineProperty(navigator, name, {
		value,
		configurable: true,
		writable: true,
	});
}

function restoreNavigator(name: string, d: PropertyDescriptor | undefined) {
	if (d) Object.defineProperty(navigator, name, d);
	else delete (navigator as unknown as Record<string, unknown>)[name];
}
let heldByOtherTab: boolean;

/** The sync API over the fake server, as the routes of server-sync answer it. */
function fakeFetch(input: string | URL | Request, init?: RequestInit) {
	const url = new URL(String(input), "http://app.test");
	fetchCalls.push(url.pathname);
	const body = init?.body ? JSON.parse(String(init.body)) : undefined;
	const r =
		url.pathname === "/api/sync/push"
			? server.push(body.entries)
			: url.pathname === "/api/sync/pull"
				? server.pull({
						cursor: Number(url.searchParams.get("cursor")),
						limit: Number(url.searchParams.get("limit")),
					})
				: server.puzzles(body);
	const res =
		r.kind === "ok"
			? new Response(JSON.stringify(r.value), { status: 200 })
			: new Response("{}", { status: r.kind === "unauthorized" ? 401 : 500 });
	return Promise.resolve(res);
}

beforeEach(() => {
	server = new FakeServer();
	server.puzzlesLeft = 0;
	fetchCalls = [];
	heldByOtherTab = false;
	store = memoryStore("player-1", "device-1");
	globalThis.fetch = fakeFetch as typeof fetch;
	// As Web Locks: with ifAvailable, a lock already held, by another tab or
	// by this one, is refused.
	const held = new Set<string>();
	setNavigator("locks", {
		request: async (
			name: string,
			_opts: { ifAvailable: boolean },
			fn: (lock: { name: string } | null) => unknown,
		) => {
			if (heldByOtherTab || held.has(name)) return fn(null);
			held.add(name);
			try {
				return await fn({ name });
			} finally {
				held.delete(name);
			}
		},
	});
	setNavigator("storage", { persist: async () => true });
});

afterEach(() => {
	globalThis.fetch = realFetch;
	restoreNavigator("locks", realLocks);
	restoreNavigator("storage", realStorage);
});

function mount() {
	const ref: { api: SyncApi | null } = { api: null };
	function Probe() {
		ref.api = useSync();
		return <span data-testid="unsent">{ref.api.status.unsent}</span>;
	}
	const client = new QueryClient();
	const view = render(
		<QueryClientProvider client={client}>
			<SyncProvider playerId="player-1">
				<Probe />
			</SyncProvider>
		</QueryClientProvider>,
	);
	return { ref, view, client };
}

const answer: AnswerPayload = {
	drillId: "m:1",
	moves: ["e2e4"],
	ms: 2000,
	solved: true,
	grade: "good",
	rule: "none",
};

describe("SyncProvider", () => {
	test("004 log.saved-after-disk: append resolves only after the store commits, then sends the entry PUSH_DELAY_MS later", async () => {
		const { ref } = mount();
		await waitFor(() => expect(fetchCalls).toContain("/api/sync/pull"));
		await waitFor(async () =>
			expect((await store.meta()).persisted).toBe(true),
		);

		let commit: () => void = () => {};
		const realAppend = store.appendLog.bind(store);
		store.appendLog = (e) =>
			new Promise<void>((resolve) => {
				commit = () => void realAppend(e).then(resolve);
			});
		let done: LogEntry | null = null;
		const pending = ref.api?.append("answer", answer).then((e) => {
			done = e;
		});
		await new Promise((r) => setTimeout(r, 50));
		expect(done).toBeNull();
		commit();
		await act(async () => {
			await pending;
		});
		expect(done).not.toBeNull();
		const entry = done as unknown as LogEntry;
		expect(entry).toMatchObject({
			v: LOG_ENTRY_VERSION,
			kind: "answer",
			deviceId: "device-1",
			payload: answer,
		});
		expect(store.entries().map((e) => e.id)).toEqual([entry.id]);

		const appendedAt = Date.now();
		await waitFor(
			() => expect(server.entries.map((e) => e.id)).toEqual([entry.id]),
			{
				timeout: PUSH_DELAY_MS + 5000,
			},
		);
		expect(Date.now() - appendedAt).toBeGreaterThanOrEqual(PUSH_DELAY_MS - 100);
		await waitFor(() => expect(ref.api?.status.unsent).toBe(0));
	}, 20_000);

	test("004 US3.3 mirror.automatic: a realtime invalidate of the sync key starts a pull and counts as heard until that pull finishes", async () => {
		const { ref, client } = mount();
		await waitFor(() => expect(fetchCalls).toContain("/api/sync/pull"));
		await waitFor(() => expect(ref.api?.status.state).toBe("idle"));
		expect(ref.api?.heard).toBe(false);

		// Hold the next pull, as a slow network would.
		let release: () => void = () => {};
		const held = new Promise<void>((r) => {
			release = r;
		});
		const plain = globalThis.fetch;
		let heldPulls = 0;
		globalThis.fetch = (async (
			input: string | URL | Request,
			init?: RequestInit,
		) => {
			if (String(input).includes("/api/sync/pull")) {
				heldPulls += 1;
				await held;
			}
			return plain(input, init);
		}) as typeof fetch;

		await act(async () => {
			// What useRealtimeInvalidation does for a server write.
			void client.invalidateQueries({ queryKey: ["sync"] });
		});
		await waitFor(() => expect(ref.api?.heard).toBe(true));
		await waitFor(() => expect(heldPulls).toBe(1));
		expect(ref.api?.heard).toBe(true);
		release();
		await waitFor(() => expect(ref.api?.heard).toBe(false));
	});

	test("004 US3.3 mirror.automatic: an invalidate heard while a pull runs starts one more pull after it, so a change committed during the pull arrives", async () => {
		const { ref, client } = mount();
		await waitFor(() => expect(fetchCalls).toContain("/api/sync/pull"));
		await waitFor(() => expect(ref.api?.status.state).toBe("idle"));

		let release: () => void = () => {};
		const held = new Promise<void>((r) => {
			release = r;
		});
		const plain = globalThis.fetch;
		let pulls = 0;
		globalThis.fetch = (async (
			input: string | URL | Request,
			init?: RequestInit,
		) => {
			if (String(input).includes("/api/sync/pull")) {
				pulls += 1;
				if (pulls === 1) await held;
			}
			return plain(input, init);
		}) as typeof fetch;

		await act(async () => {
			void client.invalidateQueries({ queryKey: ["sync"] });
		});
		await waitFor(() => expect(pulls).toBe(1));
		// A second server write commits while that pull is on the wire.
		await act(async () => {
			void client.invalidateQueries({ queryKey: ["sync"] });
		});
		await new Promise((r) => setTimeout(r, 50));
		release();
		await waitFor(() => expect(pulls).toBe(2));
		await waitFor(() => expect(ref.api?.heard).toBe(false));
	});

	test("004 US3.3 mirror.automatic: a tab without SYNC_LOCK keeps what it heard until the syncing tab finishes its pass", async () => {
		heldByOtherTab = true;
		const { ref, client } = mount();
		await waitFor(() => expect(ref.api?.status.state).toBe("idle"));
		await act(async () => {
			void client.invalidateQueries({ queryKey: ["sync"] });
		});
		await waitFor(() => expect(ref.api?.heard).toBe(true));
		// Its own refetch only re-reads the counts; the other tab's pull is
		// still to come.
		await new Promise((r) => setTimeout(r, 100));
		expect(ref.api?.heard).toBe(true);
		const tab = new BroadcastChannel("chess-coach-player-1");
		tab.postMessage({ type: "synced" });
		await waitFor(() => expect(ref.api?.heard).toBe(false));
		tab.close();
	});

	test("004 a tab that does not hold SYNC_LOCK does not sync and still counts its unsent entries", async () => {
		heldByOtherTab = true;
		await store.appendLog({
			id: "0190a000-0000-7000-8000-000000000001",
			v: 1,
			kind: "answer",
			madeAt: new Date().toISOString(),
			deviceId: "device-1",
			payload: answer,
		});
		const { ref } = mount();
		await waitFor(() => expect(ref.api?.status.unsent).toBe(1));
		await new Promise((r) => setTimeout(r, 100));
		expect(fetchCalls).toEqual([]);
		expect(SYNC_LOCK).toBe("chess-coach-sync");
	});
});
