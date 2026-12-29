/**
 * The Repertoire on the device (spec 004): the replica's base trees and
 * every edit it holds, sent or not, so an edit shows at once and works with
 * no connection. Each edit is a log entry written to the device first
 * (`edits.logged`); the effective trees are derived here with
 * `effectiveTrees`, never fetched.
 */
import { useCallback, useEffect, useMemo, useState } from "react";

import { repertoireViewOf } from "#/client/replica/views";
import { useSync } from "#/client/sync/runtime";
import { useReplicaQuery } from "#/components/replica";
import { loadOpenings, type OpeningsTable } from "#/domain/openings";
import { effectiveTrees } from "#/domain/repertoire-edits";
import type {
	EffectiveTree,
	RepertoireEditPayload,
} from "#/domain/repertoire-types";
import type { Colour } from "#/domain/types";
import { queryKeys } from "#/lib/query-keys";

export function useRepertoire() {
	const query = useReplicaQuery(queryKeys.repertoire, repertoireViewOf);
	const { append } = useSync();
	const [saving, setSaving] = useState(0);
	// Until reload: a later edit that saves does not hide that one failed.
	const [failed, setFailed] = useState(false);

	/** Make one edit, logged on the device as Answers are (ADR 0002). */
	const edit = useCallback(
		(payload: RepertoireEditPayload) => {
			setSaving((n) => n + 1);
			append("repertoire_edit", payload)
				.catch((error: unknown) => {
					console.error("repertoire: an edit was not stored", error);
					setFailed(true);
				})
				.finally(() => setSaving((n) => n - 1));
		},
		[append],
	);

	const view = query.data;
	const trees = useMemo((): Record<Colour, EffectiveTree> | null => {
		if (!view) return null;
		const derived = effectiveTrees(view.data);
		const of = (colour: Colour): EffectiveTree =>
			derived.find((t) => t.colour === colour) ?? { colour, nodes: {} };
		return { white: of("white"), black: of("black") };
	}, [view]);

	return {
		query,
		view,
		trees,
		edit,
		saving: saving > 0,
		saveFailed: failed,
	};
}

/**
 * The openings table, loaded on the Repertoire page only (its own chunk,
 * precached by the worker, so names show offline). Null until it loads.
 */
export function useOpenings(): OpeningsTable | null {
	const [table, setTable] = useState<OpeningsTable | null>(null);
	useEffect(() => {
		let live = true;
		loadOpenings()
			.then((t) => {
				if (live) setTable(t);
			})
			.catch((error: unknown) => {
				console.error("repertoire: the openings table did not load", error);
			});
		return () => {
			live = false;
		};
	}, []);
	return table;
}
