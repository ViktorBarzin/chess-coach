/**
 * The page queries, each under its key from query-keys.ts. Every page reads
 * the device's replica (spec 004), so it works with no connection; the sync
 * engine invalidates the keys when the replica changes. Only the Player
 * (`useMe`, online) and the Backfill's progress ask the server.
 */
import { useQuery } from "@tanstack/react-query";

import { app } from "#/app.config";
import {
	focusViewOf,
	meViewOf,
	mistakesOf,
	progressViewOf,
	weaknessViewOf,
} from "#/client/replica/views";
import { knownPlayer, rememberPlayer } from "#/client/store";
import type { Candidate } from "#/domain/types";
import { queryKeys } from "#/lib/query-keys";
import type { BackfillView, MeView } from "#/lib/views";
import { getBackfill, openApp } from "#/server/coach.functions";
import { isNetworkFailure, isOnline } from "./connection";
import { useRealtimeOn } from "./realtime-context";
import { replicaSnapshot, type ShellMode, useReplicaQuery } from "./replica";

function browserTimeZone(): string {
	return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/** The Player as the server knows them, creating them on first sign-in. */
async function serverMe(): Promise<MeView> {
	const me = await openApp({ data: { timeZone: browserTimeZone() } });
	rememberPlayer(me.playerId);
	// Settings changed on this device count before the server has them
	// (`settings.logged`), once the replica holds the Player's data.
	const snapshot = await replicaSnapshot(me.playerId).catch(() => null);
	if (snapshot?.meta.lastSyncAt)
		return { ...me, settings: meViewOf(snapshot).settings };
	return me;
}

/** The Player on this device when the server cannot be asked. */
async function deviceMe(): Promise<MeView> {
	const playerId = knownPlayer();
	if (!playerId) throw new Error("No Player has signed in on this device");
	return meViewOf(await replicaSnapshot(playerId));
}

/**
 * The Player as they open the app. Online it opens the app on the server
 * as before and remembers the Player on the device; offline, or when the
 * server does not answer, it is the replica's.
 */
export function useMe(mode: ShellMode) {
	return useQuery({
		queryKey: queryKeys.me,
		networkMode: "always",
		staleTime: Number.POSITIVE_INFINITY,
		retry: false,
		queryFn: async (): Promise<MeView> => {
			if (mode !== "online" || !isOnline()) return deviceMe();
			try {
				return await serverMe();
			} catch (error) {
				if (isNetworkFailure(error) && knownPlayer()) return deviceMe();
				throw error;
			}
		},
	});
}

function poll(realtime: boolean): number | false {
	return realtime ? false : app.pollMs;
}

/**
 * Backfill progress; polled while it runs, since every analysed Game moves
 * it. Import progress needs the server: with no connection the query
 * pauses and the page says so (`offline.says-needs-connection`).
 */
export function useBackfill(enabled: boolean) {
	const realtime = useRealtimeOn();
	return useQuery({
		queryKey: queryKeys.backfill,
		queryFn: () => getBackfill(),
		enabled,
		refetchInterval: (query) => {
			const view = query.state.data as BackfillView | undefined;
			return view?.state === "running" || view?.delayedUntil
				? 2_000
				: poll(realtime);
		},
	});
}

export function useWeakness() {
	return useReplicaQuery(queryKeys.weakness, weaknessViewOf);
}

export function useMistakes(area: Candidate) {
	return useReplicaQuery([...queryKeys.mistakes, area], (s) =>
		mistakesOf(s, area),
	);
}

export function useFocus() {
	return useReplicaQuery(queryKeys.focus, focusViewOf);
}

export function useProgress() {
	return useReplicaQuery(queryKeys.progress, progressViewOf);
}
