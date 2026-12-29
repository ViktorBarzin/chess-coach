/**
 * The device store (spec 004, plan "Device store"): one IndexedDB database
 * per Player, `chess-coach-<playerId>`, holding the Player's log and the
 * replica of their server rows. The log is append-only on the device
 * (`log.append-only`): only the whole database goes, after an account
 * deletion. An entry is reported stored only after a strict-durability
 * commit (`log.saved-after-disk`).
 *
 * Upgrades are additive and keyed by the old version: a new SCHEMA_VERSION
 * adds one MIGRATIONS step and one fixture case in fixtures.ts, so a new
 * app version reads everything the old one stored (`safety.version-upgrade`).
 */
import {
	type DBSchema,
	deleteDB,
	type IDBPDatabase,
	type IDBPTransaction,
	openDB,
	type StoreNames,
} from "idb";
import type { ReplicaSnapshot } from "#/client/replica/views";
import { PUZZLE_RATING_BAND, type PuzzleInfo } from "#/domain/training-types";
import { CANDIDATES, type Candidate } from "#/domain/types";
import {
	type DeviceMeta,
	type DeviceStore,
	type LogEntry,
	type LogState,
	RESERVE_TARGET,
	type ReserveNeed,
	type RowOf,
	type StoredLogEntry,
	type SyncTable,
} from "#/lib/sync-types";

export const SCHEMA_VERSION = 1;
/** Where the device id lived before 004 (src/components/device.ts). */
export const LEGACY_DEVICE_KEY = "chess-coach.device-id";
/** The Player this device last signed in as. */
export const PLAYER_KEY = "chess-coach.player";
export function dbName(playerId: string): string {
	return `chess-coach-${playerId}`;
}

/** A replica row with the server change number it arrived at. */
export type Synced<T> = T & { seq: number };
export type ReservePuzzle = PuzzleInfo & { candidate: Candidate };

/** The replica's stores, by the sync table that fills each; keyed by the change key. */
export const STORE_OF = {
	drill: "drills",
	player_game: "games",
	repertoire_base: "repertoire",
	weakness_week: "weeks",
	linked_account: "accounts",
	app_setting: "app_settings",
} as const satisfies Record<SyncTable, string>;
type RowStore = (typeof STORE_OF)[SyncTable];
type RowStores = {
	[T in SyncTable as (typeof STORE_OF)[T]]: {
		key: string;
		value: Synced<RowOf[T]>;
	};
};

export interface ReplicaDB extends DBSchema, RowStores {
	log: {
		key: string;
		value: StoredLogEntry;
		indexes: { by_state: LogState; by_drill: string };
	};
	puzzles: {
		key: string;
		value: ReservePuzzle;
		indexes: { by_candidate: Candidate };
	};
	/** `${table}:${key}` to the seq of the change that deleted it. */
	tombstones: { key: string; value: number };
	/** One record per DeviceMeta field, plus the bookkeeping keys below. */
	meta: { key: string; value: unknown };
}

type Db = IDBPDatabase<ReplicaDB>;
type UpgradeTx = IDBPTransaction<
	ReplicaDB,
	StoreNames<ReplicaDB>[],
	"versionchange"
>;

/** Each version's additive step, applied in order from the old version. */
export const MIGRATIONS: Record<number, (db: Db, tx: UpgradeTx) => void> = {
	1: (db) => {
		const log = db.createObjectStore("log", { keyPath: "id" });
		log.createIndex("by_state", "state");
		log.createIndex("by_drill", "payload.drillId");
		for (const store of Object.values(STORE_OF)) db.createObjectStore(store);
		db.createObjectStore("puzzles", { keyPath: "id" }).createIndex(
			"by_candidate",
			"candidate",
		);
		db.createObjectStore("tombstones");
		db.createObjectStore("meta");
	},
};

export function upgradeSchema(
	db: Db,
	oldVersion: number,
	newVersion: number,
	tx: UpgradeTx,
): void {
	for (let v = oldVersion + 1; v <= newVersion; v++) {
		const step = MIGRATIONS[v];
		if (!step) throw new Error(`no device store migration to version ${v}`);
		step(db, tx);
	}
}

const META_DEFAULTS: Omit<DeviceMeta, "playerId" | "deviceId"> = {
	cursor: 0,
	head: 0,
	seenSeq: 0,
	lastSyncAt: null,
	schemaVersion: SCHEMA_VERSION,
	persisted: null,
	passXmin: null,
	after: null,
};
const META_FIELDS = [
	"playerId",
	"deviceId",
	...Object.keys(META_DEFAULTS),
] as (keyof DeviceMeta)[];
/** Bumped by every write, so a memoised snapshot knows it is stale. */
const STAMP = "writeStamp";
/** `{rating, candidates}`: candidates the server ran out of at that rating. */
const EXHAUSTED = "reserveExhausted";

interface Exhausted {
	rating: number | null;
	candidates: Candidate[];
}

function storage(): Storage | null {
	try {
		return globalThis.localStorage ?? null;
	} catch {
		return null;
	}
}

export function rememberPlayer(playerId: string): void {
	storage()?.setItem(PLAYER_KEY, playerId);
}

export function knownPlayer(): string | null {
	return storage()?.getItem(PLAYER_KEY) ?? null;
}

/** Forgets who signed in last; the Player's database stays (`safety.keep-unsent`). */
export function forgetPlayer(): void {
	storage()?.removeItem(PLAYER_KEY);
}

/** Only after 001 deleted the account: the one way log entries leave the device. */
export async function deleteDeviceStore(playerId: string): Promise<void> {
	await deleteDB(dbName(playerId));
}

function logEntryOf(e: StoredLogEntry): LogEntry {
	return {
		id: e.id,
		v: e.v,
		kind: e.kind,
		madeAt: e.madeAt,
		deviceId: e.deviceId,
		payload: e.payload,
	};
}

function byMadeAt(a: LogEntry, b: LogEntry): number {
	const d = Date.parse(a.madeAt) - Date.parse(b.madeAt);
	return d || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

type WriteTx = IDBPTransaction<ReplicaDB, StoreNames<ReplicaDB>[], "readwrite">;

async function bumpStamp(tx: WriteTx): Promise<void> {
	const meta = tx.objectStore("meta");
	await meta.put(
		(((await meta.get(STAMP)) as number | undefined) ?? 0) + 1,
		STAMP,
	);
}

/** First open on this device: the device id, kept from before 004 when there is one. */
async function ensureMeta(db: Db, playerId: string): Promise<void> {
	const tx = db.transaction("meta", "readwrite");
	const meta = tx.store;
	if ((await meta.get("deviceId")) === undefined) {
		const legacy = storage()?.getItem(LEGACY_DEVICE_KEY);
		await meta.put(legacy || crypto.randomUUID(), "deviceId");
	}
	await meta.put(playerId, "playerId");
	for (const [key, value] of Object.entries(META_DEFAULTS))
		if ((await meta.get(key)) === undefined) await meta.put(value, key);
	await meta.put(SCHEMA_VERSION, "schemaVersion");
	await tx.done;
}

export type OpenDeviceStore = DeviceStore & {
	/** Everything the views read; memoised until the next write in any tab. */
	snapshot(): Promise<ReplicaSnapshot>;
	/** Called after each write, in this tab or another. Returns the unsubscribe. */
	subscribe(listener: () => void): () => void;
	close(): void;
};

export async function openDeviceStore(
	playerId: string,
	opts: { now?: () => Date } = {},
): Promise<OpenDeviceStore> {
	const now = opts.now ?? (() => new Date());
	let conn: Db | undefined;
	const db = await openDB<ReplicaDB>(dbName(playerId), SCHEMA_VERSION, {
		upgrade: (d, oldVersion, newVersion, tx) =>
			upgradeSchema(d, oldVersion, newVersion ?? SCHEMA_VERSION, tx),
		// A newer version or a deletion waits on this connection: let it go.
		blocking: () => conn?.close(),
	});
	conn = db;
	await ensureMeta(db, playerId);

	const listeners = new Set<() => void>();
	const channel =
		typeof BroadcastChannel === "undefined"
			? null
			: new BroadcastChannel(`${dbName(playerId)}-writes`);
	/**
	 * The snapshot of one stamp, cached while it is still being read, so
	 * queries that ask at the same time after a write share one read.
	 */
	let cache: { stamp: unknown; value: Promise<ReplicaSnapshot> } | null = null;
	const changed = () => {
		cache = null;
		for (const l of listeners) l();
	};
	if (channel) channel.onmessage = changed;
	const wrote = () => {
		changed();
		channel?.postMessage("write");
	};

	const readMeta = async (tx = db.transaction("meta")): Promise<DeviceMeta> => {
		const values = await Promise.all(
			META_FIELDS.map((k) => tx.objectStore("meta").get(k)),
		);
		return Object.fromEntries(
			META_FIELDS.map((k, i) => [k, values[i]]),
		) as unknown as DeviceMeta;
	};

	const store: OpenDeviceStore = {
		meta: () => readMeta(),

		async setMeta(p) {
			const tx = db.transaction("meta", "readwrite");
			for (const [k, v] of Object.entries(p)) await tx.store.put(v, k);
			await bumpStamp(tx as unknown as WriteTx);
			await tx.done;
			wrote();
		},

		async appendLog(e) {
			const tx = db.transaction(["log", "meta"], "readwrite", {
				durability: "strict",
			});
			const log = tx.objectStore("log");
			let added = false;
			if ((await log.getKey(e.id)) === undefined) {
				await log.put({
					...logEntryOf(e as StoredLogEntry),
					state: "unsent",
					own: true,
					seq: null,
				});
				await bumpStamp(tx as unknown as WriteTx);
				added = true;
			}
			await tx.done;
			if (added) wrote();
		},

		async unsent(limit) {
			const rows = await db.getAllFromIndex("log", "by_state", "unsent");
			return rows
				.filter((e) => e.own)
				.sort(byMadeAt)
				.slice(0, limit)
				.map(logEntryOf);
		},

		async markSent(ids) {
			await setStates(ids.map((id) => ({ id, state: "sent" as const })));
		},

		async markRejected(items) {
			await setStates(
				items.map(({ id, reason }) => ({
					id,
					state: "rejected" as const,
					reason,
				})),
			);
		},

		async counts() {
			const [unsent, rejected] = await Promise.all([
				db.countFromIndex("log", "by_state", "unsent"),
				db.countFromIndex("log", "by_state", "rejected"),
			]);
			return { unsent, rejected };
		},

		async applyPull(page) {
			const stores = [...new Set(Object.values(STORE_OF))] as RowStore[];
			const tx = db.transaction(
				[...stores, "log", "tombstones", "meta"],
				"readwrite",
				{ durability: "strict" },
			) as unknown as WriteTx;
			const tombstones = tx.objectStore("tombstones");
			const meta = tx.objectStore("meta");
			const deviceId = (await meta.get("deviceId")) as string;
			let top = ((await meta.get("seenSeq")) as number | undefined) ?? 0;

			for (const c of page.changes) {
				top = Math.max(top, c.seq);
				const rows = tx.objectStore(STORE_OF[c.table]);
				const tomb = `${c.table}:${c.key}`;
				const held = (await rows.get(c.key)) as { seq: number } | undefined;
				const gone = await tombstones.get(tomb);
				// Older never overwrites newer, so pages apply in any order.
				if (c.seq <= Math.max(held?.seq ?? -1, gone ?? -1)) continue;
				if ("deleted" in c) {
					await rows.delete(c.key);
					await tombstones.put(c.seq, tomb);
				} else {
					await rows.put({ ...c.row, seq: c.seq } as never, c.key);
					if (gone !== undefined) await tombstones.delete(tomb);
				}
			}

			const log = tx.objectStore("log");
			for (const { seq, ...e } of page.entries) {
				top = Math.max(top, seq);
				const held = await log.get(e.id);
				if (held === undefined) {
					await log.put({
						...logEntryOf(e as StoredLogEntry),
						state: "sent",
						own: e.deviceId === deviceId,
						seq,
					});
				} else if (held.state !== "sent" || held.seq !== seq) {
					const { reason: _reason, ...rest } = held;
					await log.put({ ...rest, state: "sent", seq });
				}
			}

			await meta.put(top, "seenSeq");
			await meta.put(page.head, "head");
			if (page.more) {
				await meta.put(page.pass?.xmin ?? null, "passXmin");
				await meta.put(page.pass?.after ?? null, "after");
			} else {
				await meta.put(page.cursor, "cursor");
				await meta.put(now().toISOString(), "lastSyncAt");
				await meta.put(null, "passXmin");
				await meta.put(null, "after");
			}
			await bumpStamp(tx);
			await tx.done;
			wrote();
		},

		async reserveNeeds(rating) {
			const tx = db.transaction(
				["puzzles", "drills", "meta"],
				"readwrite",
			) as unknown as WriteTx;
			const puzzles = tx.objectStore("puzzles");
			const drills = new Set(await tx.objectStore("drills").getAllKeys());
			const held = new Map<Candidate, string[]>(CANDIDATES.map((c) => [c, []]));
			let evicted = false;
			for (const p of await puzzles.getAll()) {
				const far = Math.abs(p.rating - rating) > PUZZLE_RATING_BAND;
				if (far || drills.has(`p:${p.id}`)) {
					await puzzles.delete(p.id);
					evicted = true;
				} else held.get(p.candidate)?.push(p.id);
			}
			const meta = tx.objectStore("meta");
			const stored = (await meta.get(EXHAUSTED)) as Exhausted | undefined;
			// What ran out at another rating may not run out at this one.
			const exhausted =
				stored?.rating === rating
					? new Set(stored.candidates)
					: new Set<Candidate>();
			await meta.put(
				{ rating, candidates: [...exhausted] } satisfies Exhausted,
				EXHAUSTED,
			);
			// A new rating clears what ran out, which the snapshot shows.
			const changed = evicted || stored?.rating !== rating;
			if (changed) await bumpStamp(tx);
			await tx.done;
			if (changed) wrote();
			return {
				have: [...held.values()].flat(),
				needs: CANDIDATES.map(
					(candidate): ReserveNeed => ({
						candidate,
						need: Math.max(
							0,
							RESERVE_TARGET - (held.get(candidate)?.length ?? 0),
						),
						exhausted: exhausted.has(candidate),
					}),
				),
			};
		},

		async addReserve(candidate, puzzles, exhausted) {
			const tx = db.transaction(
				["puzzles", "meta"],
				"readwrite",
			) as unknown as WriteTx;
			const store = tx.objectStore("puzzles");
			// A held puzzle keeps the candidate it came for, so no candidate
			// takes another's puzzles away.
			for (const p of puzzles) {
				if ((await store.getKey(p.id)) === undefined)
					await store.put({ ...p, candidate });
			}
			const meta = tx.objectStore("meta");
			const stored = ((await meta.get(EXHAUSTED)) as Exhausted | undefined) ?? {
				rating: null,
				candidates: [],
			};
			const set = new Set(stored.candidates);
			if (exhausted) set.add(candidate);
			else set.delete(candidate);
			await meta.put({ ...stored, candidates: [...set] }, EXHAUSTED);
			await bumpStamp(tx);
			await tx.done;
			wrote();
		},

		async snapshot() {
			const names: StoreNames<ReplicaDB>[] = [
				"log",
				...Object.values(STORE_OF),
				"puzzles",
				"meta",
			];
			const tx = db.transaction(names);
			const stamp = await tx.objectStore("meta").get(STAMP);
			if (cache && cache.stamp === stamp) return cache.value;
			const value = readSnapshot(tx);
			const entry = { stamp, value };
			cache = entry;
			value.catch(() => {
				if (cache === entry) cache = null;
			});
			return value;
		},

		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},

		close() {
			channel?.close();
			listeners.clear();
			db.close();
		},
	};

	async function readSnapshot(
		tx: IDBPTransaction<ReplicaDB, StoreNames<ReplicaDB>[], "readonly">,
	): Promise<ReplicaSnapshot> {
		const [
			meta,
			log,
			drills,
			games,
			bases,
			weeks,
			accounts,
			settings,
			reserve,
			exhausted,
		] = await Promise.all([
			readMeta(tx as never),
			tx.objectStore("log").getAll(),
			tx.objectStore("drills").getAll(),
			tx.objectStore("games").getAll(),
			tx.objectStore("repertoire").getAll(),
			tx.objectStore("weeks").getAll(),
			tx.objectStore("accounts").getAll(),
			tx.objectStore("app_settings").getAll(),
			tx.objectStore("puzzles").getAll(),
			tx.objectStore("meta").get(EXHAUSTED) as Promise<Exhausted | undefined>,
		]);
		return {
			playerId,
			meta,
			drills,
			games,
			bases,
			weeks,
			accounts,
			appSettings: Object.fromEntries(settings.map((s) => [s.key, s.value])),
			log,
			reserve,
			reserveExhausted: exhausted?.candidates ?? [],
		};
	}

	/** Moves own entries between states; content never changes. */
	async function setStates(
		items: { id: string; state: LogState; reason?: string }[],
	): Promise<void> {
		const tx = db.transaction(["log", "meta"], "readwrite");
		const log = tx.objectStore("log");
		let any = false;
		for (const { id, state, reason } of items) {
			const held = await log.get(id);
			if (!held || held.state === state) continue;
			const { reason: _old, ...rest } = held;
			await log.put(
				reason === undefined ? { ...rest, state } : { ...rest, state, reason },
			);
			any = true;
		}
		if (any) await bumpStamp(tx as unknown as WriteTx);
		await tx.done;
		if (any) wrote();
	}

	return store;
}
