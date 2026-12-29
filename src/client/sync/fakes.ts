/**
 * Test doubles for the sync engine (engine.test.ts): an in-memory
 * DeviceStore that keeps the DeviceStore contract of src/lib/sync-types.ts,
 * a fake server that merges by id and gives every row a seq as
 * contracts/sync-api.md says, and a transport that drops, repeats, reorders
 * and cuts messages on a seeded PRNG. No app code imports this file.
 */

import type { PuzzleInfo } from "#/domain/training-types";
import { CANDIDATES, type Candidate } from "#/domain/types";
import {
	type Change,
	type DeviceMeta,
	type DeviceStore,
	LOG_ENTRY_VERSION,
	type LogEntry,
	type PullQuery,
	type PullResponse,
	type PushInvalid,
	type PushResponse,
	type PuzzlesRequest,
	type PuzzlesResponse,
	RESERVE_TARGET,
	type StoredLogEntry,
	type SyncTransport,
	type TransportResult,
} from "#/lib/sync-types";

/** mulberry32: a small seeded PRNG, uniform in [0, 1). */
export function prng(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** A UUIDv7-shaped id from a time and the seeded PRNG, so a seed replays. */
export function seededId(ms: number, rand: () => number): string {
	const hex = (n: number, digits: number) =>
		Math.floor(n).toString(16).padStart(digits, "0").slice(-digits);
	const t = hex(ms, 12);
	const r = () => hex(rand() * 0x10000, 4);
	return `${t.slice(0, 8)}-${t.slice(8)}-7${r().slice(1)}-${(8 + Math.floor(rand() * 4)).toString(16)}${r().slice(1)}-${r()}${r()}${r()}`;
}

/** What crosses the wire: a deep copy, so no side shares objects. */
function wire<T>(v: T): T {
	return structuredClone(v);
}

function byMadeAtThenId(a: LogEntry, b: LogEntry): number {
	return a.madeAt < b.madeAt
		? -1
		: a.madeAt > b.madeAt
			? 1
			: a.id < b.id
				? -1
				: a.id > b.id
					? 1
					: 0;
}

export interface MemoryStore extends DeviceStore {
	/** Every log entry the device holds, in insertion order. */
	entries(): StoredLogEntry[];
	rows: Map<string, Change>;
	reserve: Map<Candidate, { ids: Set<string>; exhausted: boolean }>;
	close(): void;
}

/** An in-memory DeviceStore with the semantics the interface documents. */
export function memoryStore(playerId: string, deviceId: string): MemoryStore {
	let meta: DeviceMeta = {
		playerId,
		deviceId,
		cursor: 0,
		head: 0,
		seenSeq: 0,
		lastSyncAt: null,
		schemaVersion: 1,
		persisted: null,
		passXmin: null,
		after: null,
	};
	const log: StoredLogEntry[] = [];
	const byId = new Map<string, StoredLogEntry>();
	const rows = new Map<string, Change>();
	const reserve = new Map<Candidate, { ids: Set<string>; exhausted: boolean }>(
		CANDIDATES.map((c) => [c, { ids: new Set<string>(), exhausted: false }]),
	);
	const add = (e: StoredLogEntry) => {
		log.push(e);
		byId.set(e.id, e);
	};

	return {
		rows,
		reserve,
		entries: () => [...log],
		close() {},
		async meta() {
			return { ...meta };
		},
		async setMeta(p) {
			meta = { ...meta, ...p };
		},
		async appendLog(e) {
			if (byId.has(e.id)) return;
			add({ ...wire(e), state: "unsent", own: true, seq: null });
		},
		async unsent(limit) {
			return log
				.filter((e) => e.own && e.state === "unsent")
				.sort(byMadeAtThenId)
				.slice(0, limit)
				.map(({ state: _s, own: _o, seq: _q, reason: _r, ...e }) => wire(e));
		},
		async markSent(ids) {
			for (const id of ids) {
				const e = byId.get(id);
				if (e?.state === "unsent") e.state = "sent";
			}
		},
		async markRejected(items) {
			for (const { id, reason } of items) {
				const e = byId.get(id);
				if (e?.state === "unsent") {
					e.state = "rejected";
					e.reason = reason;
				}
			}
		},
		async counts() {
			let unsent = 0;
			let rejected = 0;
			for (const e of log) {
				if (!e.own) continue;
				if (e.state === "unsent") unsent += 1;
				if (e.state === "rejected") rejected += 1;
			}
			return { unsent, rejected };
		},
		async applyPull(page) {
			let seen = meta.seenSeq;
			for (const c of page.changes) {
				const k = `${c.table}:${c.key}`;
				const held = rows.get(k);
				if (held === undefined || c.seq > held.seq) {
					if ("deleted" in c) rows.delete(k);
					else rows.set(k, wire(c));
				}
				seen = Math.max(seen, c.seq);
			}
			for (const { seq, ...e } of page.entries) {
				const held = byId.get(e.id);
				if (held === undefined) {
					add({ ...wire(e), state: "sent", own: false, seq });
				} else {
					held.seq = seq;
					if (held.state === "unsent") held.state = "sent";
				}
				seen = Math.max(seen, seq);
			}
			meta = { ...meta, seenSeq: seen, head: page.head };
			if (!page.more) {
				meta = {
					...meta,
					cursor: page.cursor,
					lastSyncAt: new Date(0).toISOString(),
					passXmin: null,
					after: null,
				};
			} else if (page.pass !== null) {
				meta = { ...meta, passXmin: page.pass.xmin, after: page.pass.after };
			}
		},
		async reserveNeeds() {
			const held = CANDIDATES.map((candidate) => ({
				candidate,
				r: reserve.get(candidate) ?? {
					ids: new Set<string>(),
					exhausted: false,
				},
			}));
			return {
				have: held.flatMap(({ r }) => [...r.ids]),
				needs: held.map(({ candidate, r }) => ({
					candidate,
					need: Math.max(0, RESERVE_TARGET - r.ids.size),
					exhausted: r.exhausted,
				})),
			};
		},
		async addReserve(candidate, puzzles, exhausted) {
			const r = reserve.get(candidate);
			if (r === undefined) return;
			for (const p of puzzles) r.ids.add(p.id);
			r.exhausted = exhausted;
		},
	};
}

type ServerEntry = LogEntry & { seq: number };

/**
 * The server side of the sync API in memory: one Player, one seq counter
 * across every row, entries merged by id, a drill row written for the
 * first Answer to a Drill (plan 004, "Sync protocol").
 */
export class FakeServer {
	private seq = 0;
	readonly entries: ServerEntry[] = [];
	private readonly byId = new Map<string, ServerEntry>();
	readonly drills = new Map<string, { seq: number; addedAt: string }>();
	signedIn = true;
	/** Ids the server refuses with a 400. */
	readonly refuse = new Set<string>();
	/** Entries a pull page carries at most. */
	pageSize = 2000;
	/** Puzzles per candidate the server can still give. */
	puzzlesLeft = 1000;
	pushCalls = 0;
	pullCalls: PullQuery[] = [];

	push(entries: LogEntry[]): TransportResult<PushResponse> {
		this.pushCalls += 1;
		if (!this.signedIn) return { kind: "unauthorized" };
		if (entries.some((e) => e.v > LOG_ENTRY_VERSION))
			return { kind: "upgrade" };
		const invalid: PushInvalid["invalid"] = entries
			.filter((e) => this.refuse.has(e.id))
			.map((e) => ({ id: e.id, reason: "refused" }));
		if (invalid.length > 0) return { kind: "invalid", invalid };
		for (const e of entries) {
			if (this.byId.has(e.id)) continue;
			const stored = { ...wire(e), seq: ++this.seq };
			this.entries.push(stored);
			this.byId.set(e.id, stored);
			if (e.kind === "answer") {
				const drillId = (e.payload as { drillId: string }).drillId;
				const held = this.drills.get(drillId);
				// The row exists from the first Answer; a later one bumps nothing.
				if (held === undefined) {
					this.drills.set(drillId, { seq: ++this.seq, addedAt: e.madeAt });
				}
			}
		}
		return { kind: "ok", value: { stored: entries.map((e) => e.id) } };
	}

	pull(q: PullQuery): TransportResult<PullResponse> {
		this.pullCalls.push(q);
		if (!this.signedIn) return { kind: "unauthorized" };
		const head = this.seq;
		const start = q.after ?? q.cursor;
		const items: ({ seq: number } & ({ e: ServerEntry } | { c: Change }))[] = [
			...this.entries
				.filter((e) => e.seq > start)
				.map((e) => ({ seq: e.seq, e })),
			...[...this.drills]
				.filter(([, d]) => d.seq > start)
				.map(([id, d]) => ({
					seq: d.seq,
					c: {
						table: "drill" as const,
						key: id,
						seq: d.seq,
						row: {
							id,
							kind: "mistake" as const,
							source: { kind: "mistake" as const, gameId: "g", ply: 1 },
							area: null,
							phase: null,
							addedAt: d.addedAt,
							retiredAt: null,
							puzzle: null,
						},
					},
				})),
		].sort((a, b) => a.seq - b.seq);
		const page = items.slice(0, Math.min(q.limit, this.pageSize));
		const more = items.length > page.length;
		const last = page.at(-1)?.seq ?? start;
		return {
			kind: "ok",
			value: wire({
				changes: page.flatMap((i) => ("c" in i ? [i.c] : [])),
				entries: page.flatMap((i) => ("e" in i ? [i.e] : [])),
				cursor: more ? q.cursor : last,
				head,
				more,
				pass: more ? { xmin: q.passXmin ?? head, after: last } : null,
			}),
		};
	}

	puzzles(r: PuzzlesRequest): TransportResult<PuzzlesResponse> {
		if (!this.signedIn) return { kind: "unauthorized" };
		const have = new Set(r.have);
		const puzzles: PuzzleInfo[] = [];
		for (let i = 0; i < this.puzzlesLeft && puzzles.length < r.need; i++) {
			const id = `p:${r.candidate}:${i}`;
			if (have.has(id)) continue;
			puzzles.push({
				id,
				fen: "8/8/8/8/8/8/8/8 w - - 0 1",
				moves: [],
				rating: 1500,
				themes: [],
			});
		}
		return {
			kind: "ok",
			value: { puzzles, exhausted: puzzles.length < r.need },
		};
	}
}

export interface Faults {
	/** The request never reaches the server. */
	drop: number;
	/** The server stores the first half of a push, then the line dies. */
	cut: number;
	/** The server handles it, the answer is lost. */
	lostReply: number;
	/** The server gets the same request twice. */
	repeat: number;
	/** An earlier push arrives again, late and out of order. */
	stale: number;
}

export const NO_FAULTS: Faults = {
	drop: 0,
	cut: 0,
	lostReply: 0,
	repeat: 0,
	stale: 0,
};

/**
 * A transport to `server` that fails as `faults` says, on `rand`. With
 * `offline` set, every call answers offline.
 */
export class FaultyTransport implements SyncTransport {
	offline = false;
	faults: Faults;
	private readonly history: LogEntry[][] = [];

	constructor(
		private readonly server: FakeServer,
		private readonly rand: () => number,
		faults: Faults = NO_FAULTS,
	) {
		this.faults = faults;
	}

	private hit(p: number): boolean {
		return p > 0 && this.rand() < p;
	}

	private shuffled<T>(xs: T[]): T[] {
		const out = [...xs];
		for (let i = out.length - 1; i > 0; i--) {
			const j = Math.floor(this.rand() * (i + 1));
			[out[i], out[j]] = [out[j] as T, out[i] as T];
		}
		return out;
	}

	async push(entries: LogEntry[]): Promise<TransportResult<PushResponse>> {
		if (this.offline || this.hit(this.faults.drop)) return { kind: "offline" };
		if (this.history.length > 0 && this.hit(this.faults.stale)) {
			const old = this.history[Math.floor(this.rand() * this.history.length)];
			if (old !== undefined) this.server.push(wire(old));
		}
		const batch = this.shuffled(wire(entries));
		this.history.push(batch);
		if (this.hit(this.faults.cut)) {
			this.server.push(batch.slice(0, Math.ceil(batch.length / 2)));
			return { kind: "offline" };
		}
		let r = this.server.push(batch);
		if (this.hit(this.faults.repeat)) r = this.server.push(wire(batch));
		if (this.hit(this.faults.lostReply)) return { kind: "offline" };
		return wire(r);
	}

	async pull(q: PullQuery): Promise<TransportResult<PullResponse>> {
		if (this.offline || this.hit(this.faults.drop)) return { kind: "offline" };
		const r = this.server.pull(q);
		if (this.hit(this.faults.lostReply)) return { kind: "offline" };
		return r;
	}

	async puzzles(r: PuzzlesRequest): Promise<TransportResult<PuzzlesResponse>> {
		if (this.offline || this.hit(this.faults.drop)) return { kind: "offline" };
		return this.server.puzzles(wire(r));
	}
}
