/**
 * The Ready Offline indicator (spec 004 US3, `ready.indicator`): a header
 * button that says whether this device can train with no connection, and
 * opens the list of what is missing, with how far each download has got.
 * It must sit inside SyncProvider (src/client/sync/runtime.tsx).
 */
import { useEffect, useId, useState } from "react";

import {
	isAppleMobile,
	isStandalone,
	type WorkerState,
	workerState,
} from "#/client/pwa";
import {
	type Missing,
	type ReadinessInput,
	type ReadyItem,
	readiness,
} from "#/client/ready";
import type { ReplicaSnapshot } from "#/client/replica/views";
import {
	knownPlayer,
	type OpenDeviceStore,
	openDeviceStore,
} from "#/client/store";
import { useSync } from "#/client/sync/runtime";
import type { Candidate } from "#/domain/types";

const ITEM_LABEL: Record<ReadyItem, string> = {
	app: "App and engine",
	data: "Training data",
	puzzles: "Puzzles",
	storage: "Lasting storage",
	home_screen: "Home Screen",
};

/** Until the worker is active and complete, look again this often. */
const WORKER_POLL_MS = 2000;

type StoreFacts = Pick<
	ReadinessInput,
	"synced" | "head" | "seenSeq" | "paging" | "reserve" | "persisted"
>;

/** What the device store holds for Ready Offline, kept current as it changes. */
function useStoreFacts(): StoreFacts | null {
	const [facts, setFacts] = useState<StoreFacts | null>(null);
	useEffect(() => {
		const playerId = knownPlayer();
		if (!playerId) return;
		let live = true;
		let store: OpenDeviceStore | null = null;
		let unsubscribe = () => {};
		const read = async () => {
			if (!store) return;
			const snapshot = await store.snapshot();
			if (live) setFacts(storeFacts(snapshot));
		};
		void openDeviceStore(playerId).then((opened) => {
			if (!live) return opened.close();
			store = opened;
			unsubscribe = opened.subscribe(() => void read());
			void read();
		});
		return () => {
			live = false;
			unsubscribe();
			store?.close();
		};
	}, []);
	return facts;
}

function storeFacts(snapshot: ReplicaSnapshot): StoreFacts {
	const { meta } = snapshot;
	const held = new Map<Candidate, number>();
	for (const p of snapshot.reserve)
		held.set(p.candidate, (held.get(p.candidate) ?? 0) + 1);
	const exhausted = new Set(snapshot.reserveExhausted);
	return {
		synced: meta.lastSyncAt !== null,
		head: meta.head,
		seenSeq: meta.seenSeq,
		paging: meta.passXmin !== null,
		persisted: meta.persisted,
		reserve: [...new Set([...held.keys(), ...exhausted])].map((candidate) => ({
			candidate,
			held: held.get(candidate) ?? 0,
			exhausted: exhausted.has(candidate),
		})),
	};
}

/** The worker's side, polled until it is active with a complete precache. */
function useWorkerState(): WorkerState {
	const [state, setState] = useState<WorkerState>({
		workerActive: false,
		precacheComplete: false,
	});
	useEffect(() => {
		let live = true;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const check = async () => {
			const next = await workerState().catch(() => null);
			if (!live) return;
			if (next) setState(next);
			if (!next?.workerActive || !next.precacheComplete)
				timer = setTimeout(check, WORKER_POLL_MS);
		};
		void check();
		return () => {
			live = false;
			clearTimeout(timer);
		};
	}, []);
	return state;
}

function ItemList({ items }: { items: Missing[] }) {
	return (
		<ul className="flex flex-col gap-2">
			{items.map((m) => (
				<li key={m.item} data-testid={`ready-item-${m.item}`}>
					<span className="font-medium">{ITEM_LABEL[m.item]}</span>
					{m.progress === null ? null : (
						<span
							className="ml-1 text-ink-soft"
							data-testid={`ready-progress-${m.item}`}
						>
							{Math.floor(m.progress * 100)}%
						</span>
					)}
					<p className="text-ink-soft">{m.detail}</p>
				</li>
			))}
		</ul>
	);
}

export function ReadyOffline() {
	const { heard } = useSync();
	const worker = useWorkerState();
	const facts = useStoreFacts();
	const [open, setOpen] = useState(false);
	const [device, setDevice] = useState({ ios: false, standalone: false });
	const panelId = useId();
	useEffect(() => {
		setDevice({ ios: isAppleMobile(), standalone: isStandalone() });
	}, []);

	const result = readiness({
		...worker,
		...device,
		heard,
		...(facts ?? {
			synced: false,
			head: 0,
			seenSeq: 0,
			paging: false,
			reserve: [],
			persisted: null,
		}),
	});

	return (
		<div className="relative">
			<button
				type="button"
				data-testid="ready-offline"
				data-ready={result.ready}
				aria-expanded={open}
				aria-controls={panelId}
				onClick={() => setOpen((o) => !o)}
				// A 44-point tap target around a small chip (002 `layout.actions-reachable`).
				className="-my-1 flex min-h-11 items-center"
			>
				{/* One width and left-aligned text in both states, so neither
				    the label nor the header's other items move when it changes
				    (002 layout.no-shift). 8rem holds "Not ready offline". */}
				<span
					className={`min-w-32 rounded-full border px-2.5 py-0.5 text-left text-xs whitespace-nowrap ${
						result.ready ? "border-club text-club" : "border-rule text-ink-soft"
					}`}
				>
					{result.ready ? "Ready Offline" : "Not ready offline"}
				</span>
			</button>
			{open ? (
				<div
					id={panelId}
					data-testid="ready-missing"
					className="absolute left-0 z-30 mt-1 max-h-[60dvh] w-[min(18rem,calc(100vw-2.5rem))] overflow-y-auto rounded-lg border border-rule bg-paper p-3 text-sm shadow-lg"
				>
					{result.ready ? (
						<p>
							Everything needed to train with no connection is on this device.
						</p>
					) : (
						<>
							<p className="mb-2 font-semibold">
								Still missing for offline use
							</p>
							<ItemList items={result.missing} />
						</>
					)}
					{result.warnings.length > 0 ? (
						<div role="alert" className="mt-2">
							<ItemList items={result.warnings} />
						</div>
					) : null}
				</div>
			) : null}
		</div>
	);
}
