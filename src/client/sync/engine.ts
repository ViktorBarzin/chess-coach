/**
 * The sync engine (plan 004, "Sync protocol"): a pure state machine over an
 * injected DeviceStore and SyncTransport, so the property runs in
 * engine.test.ts drive it without a browser. One `syncOnce` pushes every
 * unsent own entry, pulls every page newer than the cursor, then tops up the
 * puzzle reserve. Nothing here deletes an entry: a stop for any reason keeps
 * the unsent ones for the next pass (`safety.keep-unsent`).
 */
import {
	type DeviceStore,
	HAVE_MAX,
	PULL_LIMIT_MAX,
	PUSH_MAX,
	RESERVE_TARGET,
	type SyncStatus,
	type SyncTransport,
	type TransportResult,
} from "#/lib/sync-types";

export interface SyncEngineDeps {
	store: DeviceStore;
	transport: SyncTransport;
	/** The Player's puzzle rating, for the reserve's band. */
	rating: () => Promise<number>;
	now: () => Date;
	/**
	 * Called after a pass stored something the views show; `settings` when it
	 * holds a setting of the Player, which the `me` view reads.
	 */
	onChange?: (change: { settings: boolean }) => void;
}

export interface SyncEngine {
	/**
	 * One full pass. A call while a pass runs joins it and makes it run once
	 * more, so an entry appended mid-pass is not left for the next trigger.
	 */
	syncOnce(): Promise<SyncStatus>;
	status(): SyncStatus;
	/** Re-reads the pending counts, for example after an append. */
	refresh(): Promise<SyncStatus>;
	subscribe(fn: (s: SyncStatus) => void): () => void;
}

type StopState = Exclude<SyncStatus["state"], "idle" | "syncing">;

function stopState(
	r: Exclude<TransportResult<unknown>, { kind: "ok" }>,
): StopState {
	switch (r.kind) {
		case "offline":
			return "offline";
		case "unauthorized":
			return "signed_out";
		case "upgrade":
			return "upgrade";
		case "invalid":
		case "error":
			return "error";
	}
}

export function createSyncEngine(deps: SyncEngineDeps): SyncEngine {
	const { store, transport } = deps;
	const listeners = new Set<(s: SyncStatus) => void>();
	let current: SyncStatus = {
		state: "idle",
		unsent: 0,
		rejected: 0,
		lastSyncAt: null,
		ready: null,
	};
	let running: Promise<SyncStatus> | null = null;
	let again = false;

	function set(p: Partial<SyncStatus>): SyncStatus {
		current = { ...current, ...p };
		for (const fn of listeners) fn(current);
		return current;
	}

	async function counts(): Promise<Partial<SyncStatus>> {
		const [c, meta] = await Promise.all([store.counts(), store.meta()]);
		return { ...c, lastSyncAt: meta.lastSyncAt };
	}

	/** Pushes every unsent own entry; null when done, else why it stopped. */
	async function push(): Promise<StopState | null> {
		for (;;) {
			const batch = await store.unsent(PUSH_MAX);
			if (batch.length === 0) return null;
			const ids = new Set(batch.map((e) => e.id));
			const r = await transport.push(batch);
			if (r.kind === "ok") {
				// A 200 that names none of the batch would loop for ever.
				if (!r.value.stored.some((id) => ids.has(id))) return "error";
				await store.markSent(r.value.stored);
			} else if (r.kind === "invalid") {
				// Nothing of the batch was stored: set the refused ones aside
				// and send the rest again.
				const refused = r.invalid.filter((i) => ids.has(i.id));
				if (refused.length === 0) return "error";
				await store.markRejected(refused);
			} else {
				return stopState(r);
			}
			set(await counts());
		}
	}

	/** Pulls pages until the server has no more. */
	async function pull(): Promise<StopState | null> {
		for (;;) {
			const meta = await store.meta();
			const r = await transport.pull({
				cursor: meta.cursor,
				limit: PULL_LIMIT_MAX,
				...(meta.passXmin !== null && meta.after !== null
					? { passXmin: meta.passXmin, after: meta.after }
					: {}),
			});
			if (r.kind !== "ok") return stopState(r);
			await store.applyPull(r.value);
			if (r.value.changes.length > 0 || r.value.entries.length > 0) {
				deps.onChange?.({
					settings:
						r.value.changes.some((c) => c.table === "app_setting") ||
						r.value.entries.some((e) => e.kind === "setting"),
				});
			}
			if (!r.value.more) return null;
		}
	}

	/** Tops each candidate's reserve up to RESERVE_TARGET. */
	async function topUp(): Promise<StopState | null> {
		const { have: held, needs } = await store.reserveNeeds(await deps.rating());
		// A puzzle's themes often match several candidates. Every request
		// lists what the device holds, including what an earlier candidate
		// got in this pass, so the server never sends a later candidate a
		// puzzle the store would drop as already held.
		const have = new Set(held);
		for (const n of needs) {
			if (n.need <= 0 || n.exhausted) continue;
			const r = await transport.puzzles({
				candidate: n.candidate,
				need: Math.min(n.need, RESERVE_TARGET),
				have: [...have].slice(0, HAVE_MAX),
			});
			if (r.kind !== "ok") return stopState(r);
			for (const p of r.value.puzzles) have.add(p.id);
			await store.addReserve(n.candidate, r.value.puzzles, r.value.exhausted);
			if (r.value.puzzles.length > 0) deps.onChange?.({ settings: false });
		}
		return null;
	}

	async function pass(): Promise<SyncStatus> {
		set({ state: "syncing", ...(await counts()) });
		// A push the server cannot take (a newer entry format, a server
		// fault) keeps its entries unsent but must not stop downloads; with
		// no connection or no sign-in the pull would fail the same way.
		const pushed = await push();
		const stop =
			pushed === "offline" || pushed === "signed_out"
				? pushed
				: ((await pull()) ?? (await topUp()) ?? pushed);
		if (stop === null) {
			await store.setMeta({ lastSyncAt: deps.now().toISOString() });
		}
		return set({ state: stop ?? "idle", ...(await counts()) });
	}

	async function loop(): Promise<SyncStatus> {
		let s: SyncStatus;
		do {
			again = false;
			s = await pass();
		} while (again && s.state === "idle");
		return s;
	}

	return {
		syncOnce() {
			if (running !== null) {
				again = true;
				return running;
			}
			const p = loop()
				.catch((err: unknown) => {
					// A store or transport that throws is a bug; report it as
					// an error state and keep every entry.
					console.error("sync pass failed", err);
					return set({ state: "error" });
				})
				.finally(() => {
					running = null;
				});
			running = p;
			return p;
		},
		status: () => current,
		async refresh() {
			return set(await counts());
		},
		subscribe(fn) {
			listeners.add(fn);
			return () => {
				listeners.delete(fn);
			};
		},
	};
}
