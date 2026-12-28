/**
 * The page queries, each under its key from query-keys.ts. Server functions
 * are called only from here and the routes. When realtime is off the
 * queries poll every `app.pollMs` instead.
 */
import { useQuery } from "@tanstack/react-query";

import { app } from "#/app.config";
import { queryKeys } from "#/lib/query-keys";
import type { BackfillView } from "#/lib/views";
import {
	getBackfill,
	getFocus,
	getProgress,
	getWeakness,
	openApp,
} from "#/server/coach.functions";
import { useRealtimeOn } from "./realtime-context";

function browserTimeZone(): string {
	return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/** The Player as they open the app; creating them on first sign-in. */
export function useMe() {
	return useQuery({
		queryKey: queryKeys.me,
		queryFn: () => openApp({ data: { timeZone: browserTimeZone() } }),
		staleTime: Number.POSITIVE_INFINITY,
	});
}

function poll(realtime: boolean): number | false {
	return realtime ? false : app.pollMs;
}

/** Backfill progress; polled while it runs, since every analysed Game moves it. */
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
	const realtime = useRealtimeOn();
	return useQuery({
		queryKey: queryKeys.weakness,
		queryFn: () => getWeakness(),
		refetchInterval: poll(realtime),
	});
}

export function useFocus() {
	const realtime = useRealtimeOn();
	return useQuery({
		queryKey: queryKeys.focus,
		queryFn: () => getFocus(),
		refetchInterval: poll(realtime),
	});
}

export function useProgress() {
	const realtime = useRealtimeOn();
	return useQuery({
		queryKey: queryKeys.progress,
		queryFn: () => getProgress(),
		refetchInterval: poll(realtime),
	});
}
