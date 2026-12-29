/**
 * The Repertoire on the device: the server's base trees and edits, plus
 * the edits this tab made that the server has not echoed yet, so an edit
 * shows at once. The effective trees are derived here with
 * `effectiveTrees`, never fetched.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";

import { app } from "#/app.config";
import { deviceId } from "#/components/device";
import { useRealtimeOn } from "#/components/realtime-context";
import { effectiveTrees } from "#/domain/repertoire-edits";
import {
	EDIT_REFUSED,
	type EffectiveTree,
	type RepertoireEditEntry,
	type RepertoireEditPayload,
} from "#/domain/repertoire-types";
import type { Colour } from "#/domain/types";
import { queryKeys } from "#/lib/query-keys";
import {
	getRepertoire,
	submitRepertoireEdit,
} from "#/server/repertoire.functions";

export function useRepertoire() {
	const realtime = useRealtimeOn();
	const client = useQueryClient();
	const query = useQuery({
		queryKey: queryKeys.repertoire,
		queryFn: () => getRepertoire(),
		refetchInterval: realtime ? false : app.pollMs,
	});
	const [local, setLocal] = useState<RepertoireEditEntry[]>([]);
	// Until reload: a later edit that saves does not hide that one failed.
	const [failed, setFailed] = useState(false);

	const submit = useMutation({
		mutationFn: (entry: RepertoireEditEntry & { deviceId: string }) =>
			submitRepertoireEdit({ data: entry }),
		// A refused edit stays refused; only a fault is worth another try.
		retry: (count, err) => count < 3 && !err.message.includes(EDIT_REFUSED),
		// The failed edit leaves the tree, which shows what the server keeps.
		onError: (_err, entry) => {
			setLocal((l) => l.filter((e) => e.id !== entry.id));
			setFailed(true);
		},
		onSuccess: () =>
			Promise.all([
				client.invalidateQueries({ queryKey: queryKeys.repertoire }),
				client.invalidateQueries({ queryKey: queryKeys.training }),
			]),
	});

	/** Make one edit, stamped on the device as Answers are (ADR 0002). */
	const edit = useCallback(
		(payload: RepertoireEditPayload) => {
			const entry: RepertoireEditEntry = {
				id: crypto.randomUUID(),
				madeAt: new Date().toISOString(),
				payload,
			};
			setLocal((l) => [...l, entry]);
			submit.mutate({ ...entry, deviceId: deviceId(window.localStorage) });
		},
		[submit.mutate],
	);

	const view = query.data;
	const trees = useMemo((): Record<Colour, EffectiveTree> | null => {
		if (!view) return null;
		const known = new Set(view.data.edits.map((e) => e.id));
		const edits = [
			...view.data.edits,
			...local.filter((e) => !known.has(e.id)),
		];
		const derived = effectiveTrees({ bases: view.data.bases, edits });
		const of = (colour: Colour): EffectiveTree =>
			derived.find((t) => t.colour === colour) ?? { colour, nodes: {} };
		return { white: of("white"), black: of("black") };
	}, [view, local]);

	return {
		query,
		view,
		trees,
		edit,
		saving: submit.isPending,
		saveFailed: failed,
	};
}
