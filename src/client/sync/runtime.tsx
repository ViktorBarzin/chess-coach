/**
 * Wires the sync engine into the page (plan 004, "Sync protocol"):
 * `SyncProvider` opens the Player's device store, runs `syncOnce` on every
 * trigger, and `useSync().append` writes a log entry durably before anyone
 * hears of it (`log.saved-after-disk`).
 *
 * Triggers: mount, the `online` event, a realtime invalidate of ["sync"],
 * every SYNC_INTERVAL_MS while visible (all through one query on
 * queryKeys.sync), and PUSH_DELAY_MS after each append. Only the tab that
 * holds the Web Lock SYNC_LOCK syncs; the others hear the change on a
 * BroadcastChannel and refresh their replica views.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { type OpenDeviceStore, openDeviceStore } from "#/client/store";
import { PUZZLE_RATING_DEFAULT } from "#/domain/training-types";
import { queryKeys, REPLICA_KEYS } from "#/lib/query-keys";
import {
	LOG_ENTRY_VERSION,
	type LogEntry,
	type LogKind,
	PUSH_DELAY_MS,
	SYNC_INTERVAL_MS,
	SYNC_LOCK,
	type SyncStatus,
} from "#/lib/sync-types";
import { createSyncEngine, type SyncEngine } from "./engine";
import { httpTransport } from "./transport";
import { uuidv7 } from "./uuid";

export interface SyncApi {
	status: SyncStatus;
	/** Resolves once the entry is on disk; only then show it as saved. */
	append(kind: LogKind, payload: LogEntry["payload"]): Promise<LogEntry>;
	syncNow(): void;
	/**
	 * The server said something changed (a realtime invalidate of
	 * ["sync"]) and no pull has finished since (`ready.indicator`).
	 */
	heard: boolean;
}

/**
 * Between the Player's tabs: an entry was appended, the replica changed, or
 * the tab holding SYNC_LOCK finished a pass with nothing heard left over.
 */
type Message =
	| { type: "appended"; setting: boolean }
	| { type: "changed"; settings: boolean }
	| { type: "synced" };

const SyncContext = createContext<SyncApi | null>(null);

const INITIAL: SyncStatus = {
	state: "idle",
	unsent: 0,
	rejected: 0,
	lastSyncAt: null,
	ready: null,
};

/**
 * Runs `fn` only if this tab gets SYNC_LOCK now; null when another tab
 * holds it. While this tab holds it (`holding`), `fn` runs at once: Web
 * Locks refuse the holder's own `ifAvailable` request, and a pass asked
 * for during a pass must reach the engine, which runs one more pass after
 * the current one (a change committed while a pull was on the wire).
 */
async function withSyncLock<T>(
	holding: { current: boolean },
	fn: () => Promise<T>,
): Promise<T | null> {
	const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
	// Without Web Locks (iOS before 15.4) the tab syncs alone.
	if (locks === undefined || holding.current) return fn();
	return locks.request(SYNC_LOCK, { ifAvailable: true }, async (lock) => {
		if (lock === null) return null;
		holding.current = true;
		try {
			return await fn();
		} finally {
			holding.current = false;
		}
	});
}

export function SyncProvider({
	playerId,
	rating,
	children,
}: {
	/** Null until the Player is known: nothing opens or syncs. */
	playerId: string | null;
	/** The Player's puzzle rating (002 `puzzle.player-rating`) for the reserve. */
	rating?: () => Promise<number>;
	children: ReactNode;
}) {
	const queryClient = useQueryClient();
	const [status, setStatus] = useState<SyncStatus>(INITIAL);
	const [engine, setEngine] = useState<SyncEngine | null>(null);
	const storeRef = useRef<Promise<OpenDeviceStore> | null>(null);
	const channelRef = useRef<BroadcastChannel | null>(null);
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const holdingLock = useRef(false);
	const ratingRef = useRef(rating);
	ratingRef.current = rating;
	// Each realtime invalidate of the sync key raises `heardGen`; a pass that
	// started after it and finished clears it.
	const heardGen = useRef(0);
	const doneGen = useRef(0);
	const [heard, setHeard] = useState(false);

	const invalidateReplica = useCallback(() => {
		for (const key of REPLICA_KEYS) {
			void queryClient.invalidateQueries({ queryKey: key });
		}
	}, [queryClient]);

	const syncKey = useMemo(() => [...queryKeys.sync, playerId], [playerId]);

	const syncNow = useCallback(() => {
		void queryClient.refetchQueries({ queryKey: syncKey });
	}, [queryClient, syncKey]);

	const scheduleSync = useCallback(() => {
		if (timerRef.current !== null) clearTimeout(timerRef.current);
		timerRef.current = setTimeout(() => {
			timerRef.current = null;
			syncNow();
		}, PUSH_DELAY_MS);
	}, [syncNow]);

	// Open the store, make the engine, ask once for lasting storage.
	useEffect(() => {
		if (playerId === null) return;
		let live = true;
		const opened = openDeviceStore(playerId);
		storeRef.current = opened;
		const channel =
			typeof BroadcastChannel === "undefined"
				? null
				: new BroadcastChannel(`chess-coach-${playerId}`);
		channelRef.current = channel;
		let unsubscribe = () => {};
		void opened.then(async (store) => {
			if (!live) return;
			const e = createSyncEngine({
				store,
				transport: httpTransport(),
				rating: () =>
					ratingRef.current?.() ?? Promise.resolve(PUZZLE_RATING_DEFAULT),
				now: () => new Date(),
				onChange: ({ settings }) => {
					invalidateReplica();
					// Realtime may be off (poll mode), so a setting pulled from
					// another device refreshes `me` here too.
					if (settings)
						void queryClient.invalidateQueries({ queryKey: queryKeys.me });
					channel?.postMessage({ type: "changed", settings } satisfies Message);
				},
			});
			unsubscribe = e.subscribe(setStatus);
			setEngine(e);
			void e.refresh();
			const meta = await store.meta();
			if (meta.persisted !== true && navigator.storage?.persist) {
				const persisted = await navigator.storage.persist().catch(() => false);
				await store.setMeta({ persisted });
			}
		});
		return () => {
			live = false;
			unsubscribe();
			channel?.close();
			channelRef.current = null;
			if (timerRef.current !== null) clearTimeout(timerRef.current);
			setEngine(null);
			storeRef.current = null;
			void opened.then((store) => store.close());
		};
	}, [playerId, invalidateReplica, queryClient]);

	// Other tabs: an append there may need this tab to send it, a change
	// there changes what this tab shows.
	useEffect(() => {
		const channel = channelRef.current;
		if (channel === null || engine === null) return;
		const onMessage = (ev: MessageEvent<Message>) => {
			if (ev.data.type === "synced") {
				// What this tab heard, the syncing tab heard too and has pulled.
				doneGen.current = heardGen.current;
				setHeard(false);
				return;
			}
			invalidateReplica();
			void engine.refresh();
			if (ev.data.type === "changed" && ev.data.settings)
				void queryClient.invalidateQueries({ queryKey: queryKeys.me });
			if (ev.data.type === "appended") {
				if (ev.data.setting) {
					void queryClient.invalidateQueries({ queryKey: queryKeys.me });
				}
				scheduleSync();
			}
		};
		channel.addEventListener("message", onMessage);
		return () => channel.removeEventListener("message", onMessage);
	}, [engine, invalidateReplica, scheduleSync, queryClient]);

	useEffect(() => {
		window.addEventListener("online", syncNow);
		return () => window.removeEventListener("online", syncNow);
	}, [syncNow]);

	useQuery({
		queryKey: syncKey,
		enabled: engine !== null,
		networkMode: "always",
		refetchInterval: SYNC_INTERVAL_MS,
		refetchIntervalInBackground: false,
		refetchOnReconnect: true,
		refetchOnWindowFocus: true,
		staleTime: 0,
		retry: false,
		queryFn: async (): Promise<SyncStatus> => {
			if (engine === null) return INITIAL;
			const gen = heardGen.current;
			const s = await withSyncLock(holdingLock, () => engine.syncOnce());
			// Without the lock, the tab holding it runs the pass, and says
			// "synced" when it is done; until then what this tab heard stands.
			if (s === null) return engine.refresh();
			if (s.state === "idle") {
				doneGen.current = Math.max(doneGen.current, gen);
				const stillHeard = heardGen.current > doneGen.current;
				setHeard(stillHeard);
				if (!stillHeard)
					channelRef.current?.postMessage({
						type: "synced",
					} satisfies Message);
			}
			return s;
		},
	});

	// A realtime event names the sync key with an invalidate; the 60 s
	// interval and our own triggers refetch without one.
	useEffect(() => {
		return queryClient.getQueryCache().subscribe((event) => {
			if (
				event.type === "updated" &&
				event.action.type === "invalidate" &&
				event.query.queryKey[0] === queryKeys.sync[0]
			) {
				heardGen.current += 1;
				setHeard(true);
			}
		});
	}, [queryClient]);

	const append = useCallback(
		async (kind: LogKind, payload: LogEntry["payload"]): Promise<LogEntry> => {
			const opened = storeRef.current;
			if (opened === null) throw new Error("useSync: the store is not open");
			const store = await opened;
			const { deviceId } = await store.meta();
			const now = new Date();
			const entry: LogEntry = {
				id: uuidv7(now.getTime()),
				v: LOG_ENTRY_VERSION,
				kind,
				madeAt: now.toISOString(),
				deviceId,
				payload,
			};
			await store.appendLog(entry);
			const setting = kind === "setting";
			channelRef.current?.postMessage({
				type: "appended",
				setting,
			} satisfies Message);
			invalidateReplica();
			if (setting) {
				void queryClient.invalidateQueries({ queryKey: queryKeys.me });
			}
			void engine?.refresh();
			scheduleSync();
			return entry;
		},
		[engine, invalidateReplica, scheduleSync, queryClient],
	);

	const api = useMemo<SyncApi>(
		() => ({ status, append, syncNow, heard }),
		[status, append, syncNow, heard],
	);
	return <SyncContext.Provider value={api}>{children}</SyncContext.Provider>;
}

export function useSync(): SyncApi {
	const api = useContext(SyncContext);
	if (api === null) throw new Error("useSync must be used inside SyncProvider");
	return api;
}
