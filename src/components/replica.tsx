/**
 * The page queries' one source (spec 004, plan "Device store"): the
 * Player's replica in IndexedDB, read through the pure views of
 * src/client/replica/views.ts under the same query keys the server
 * functions used, so a page reads the same types online or offline. The
 * sync engine invalidates these keys after each write and pull.
 */
import { useQuery } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext } from "react";

import type { ReplicaSnapshot } from "#/client/replica/views";
import { openDeviceStore } from "#/client/store";
import { useSync } from "#/client/sync/runtime";

/** How the Player's app runs: with the server, without it, or with the sign-in gone. */
export type ShellMode = "online" | "offline" | "signed_out";

interface Shell {
	mode: ShellMode;
	playerId: string;
}

const ShellContext = createContext<Shell | null>(null);

export function ShellProvider({
	mode,
	playerId,
	children,
}: Shell & { children: ReactNode }) {
	return (
		<ShellContext.Provider value={{ mode, playerId }}>
			{children}
		</ShellContext.Provider>
	);
}

export function useShell(): Shell {
	const shell = useContext(ShellContext);
	if (!shell) throw new Error("useShell outside AppShell");
	return shell;
}

type OpenStore = Awaited<ReturnType<typeof openDeviceStore>>;
const stores = new Map<string, Promise<OpenStore>>();

/**
 * The Player's store for reading, one per tab. A write in another
 * connection bumps a stamp that `snapshot()` checks, so a read here never
 * returns a stale snapshot.
 */
export function replicaStore(playerId: string): Promise<OpenStore> {
	let store = stores.get(playerId);
	if (!store) {
		store = openDeviceStore(playerId);
		stores.set(playerId, store);
		// A failed open is tried again on the next read.
		store.catch(() => stores.delete(playerId));
	}
	return store;
}

/** Closes and forgets the read connection, before the database is deleted. */
export async function closeReplicaStore(playerId: string): Promise<void> {
	const store = stores.get(playerId);
	stores.delete(playerId);
	if (store) (await store.catch(() => null))?.close();
}

export async function replicaSnapshot(
	playerId: string,
): Promise<ReplicaSnapshot> {
	return (await replicaStore(playerId)).snapshot();
}

/**
 * True once the device has finished one pull, or when sync has stopped
 * short of one. Until then a page waits instead of showing empty data as
 * if the Player had none.
 */
function useReplicaReady(): boolean {
	const { status } = useSync();
	return (
		status.lastSyncAt !== null || !["idle", "syncing"].includes(status.state)
	);
}

/**
 * One page query over the replica. `networkMode: "always"`, so it runs with
 * no connection; `read` is one of the views functions.
 */
export function useReplicaQuery<T>(
	queryKey: readonly unknown[],
	read: (snapshot: ReplicaSnapshot, now: Date) => T,
	options: { enabled?: boolean } = {},
) {
	const { playerId } = useShell();
	const ready = useReplicaReady();
	return useQuery({
		queryKey,
		queryFn: async () => read(await replicaSnapshot(playerId), new Date()),
		networkMode: "always",
		enabled: ready && options.enabled !== false,
		retry: false,
	});
}

/** The stamp of a setting change made through a server call: an entry of the log like any other. */
export interface EntryStamp {
	id: string;
	deviceId: string;
	madeAt: string;
}

/** A new stamp with this device's id from the store, so every entry names the same device. */
export async function entryStamp(playerId: string): Promise<EntryStamp> {
	const { deviceId } = await (await replicaStore(playerId)).meta();
	return {
		id: crypto.randomUUID(),
		deviceId,
		madeAt: new Date().toISOString(),
	};
}

/** "14:02" today, else "28 Dec 14:02", in the device's time zone. */
export function formatSyncTime(at: string, now = new Date()): string {
	const when = new Date(at);
	const time = when.toLocaleTimeString("en-GB", {
		hour: "2-digit",
		minute: "2-digit",
	});
	if (when.toDateString() === now.toDateString()) return time;
	const day = when.toLocaleDateString("en-GB", {
		day: "numeric",
		month: "short",
	});
	return `${day} ${time}`;
}

/** When the device last received the server's data (`offline.shows-last-sync`). */
export function LastSync() {
	return <LastSyncText at={useSync().status.lastSyncAt} />;
}

export function LastSyncText({ at }: { at: string | null }) {
	return (
		<p className="num text-xs text-ink-soft" data-testid="last-sync">
			{at ? `Last synced ${formatSyncTime(at)}` : "Not synced yet"}
		</p>
	);
}
