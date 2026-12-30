/**
 * The queries of the Game list, the Game Reports and the status line
 * (005). The list and the reports read the device's replica, so they work
 * offline (`offline.reports`); only the status line, its minutes-left
 * estimates and the button ask the server.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { app } from "#/app.config";
import { gameListOf, gameReportOf } from "#/client/replica/views";
import { queryKeys } from "#/lib/query-keys";
import type { CheckNowResult, CheckStatusView } from "#/lib/views";
import { checkNow, getCheckStatus } from "#/server/games.functions";
import { NeedsConnection, needsServer, useOnline } from "../connection";
import { useRealtimeOn } from "../realtime-context";
import { useReplicaQuery } from "../replica";
import { STATUS_POLL_MS, statusActive } from "./status";

/** Rows per page of the list (`list.recent`). */
export const GAME_PAGE = 20;

export function useGameList(limit: number) {
	return useReplicaQuery([...queryKeys.games, "list", limit], (s) =>
		gameListOf(s, limit),
	);
}

export function useGameReport(gameId: string) {
	return useReplicaQuery([...queryKeys.games, "report", gameId], (s) =>
		gameReportOf(s, gameId),
	);
}

/**
 * The status line (`status.line`, `status.live`): online only. The jobs pod
 * invalidates it when a check starts, finishes or fails, when the engine
 * claims a Game and when a Game is derived; it polls every 15 s while
 * anything is pending, in case a message is missed.
 */
export function useCheckStatus(enabled: boolean) {
	const online = useOnline();
	const realtime = useRealtimeOn();
	return useQuery({
		queryKey: queryKeys.checks,
		// A request that got no answer is NeedsConnection: with the server out
		// of reach the button is disabled, as with the browser offline
		// (`check.offline`). navigator.onLine can stay true then.
		queryFn: () => needsServer(() => getCheckStatus()),
		enabled: enabled && online,
		retry: (failures, error) =>
			!(error instanceof NeedsConnection) && failures < 3,
		refetchInterval: (query) => {
			const view = query.state.data as CheckStatusView | undefined;
			if (view && statusActive(view, new Date())) return STATUS_POLL_MS;
			return realtime ? false : app.pollMs;
		},
	});
}

/**
 * The tap (`check.button`). It resolves once the status line holds the
 * server's answer, so "Checking" shows from the tap on
 * (`outcome.check-feedback-1s`). Nothing is asked for notification
 * permission here (`push.default-on`, US5.5).
 */
export function useCheckNow() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (): Promise<CheckNowResult> => {
			const result = await needsServer(() => checkNow());
			await queryClient.refetchQueries({ queryKey: queryKeys.checks });
			return result;
		},
		networkMode: "always",
	});
}

/** The time now, ticking every `everyMs` while `on`. */
export function useNow(on: boolean, everyMs = 1000): Date {
	const [now, setNow] = useState(() => new Date());
	useEffect(() => {
		setNow(new Date());
		if (!on) return;
		const id = window.setInterval(() => setNow(new Date()), everyMs);
		return () => window.clearInterval(id);
	}, [on, everyMs]);
	return now;
}
