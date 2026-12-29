import { describe, expect, test } from "bun:test";
import { childKey, START_KEY } from "#/domain/position-key";
import { effectiveTrees } from "#/domain/repertoire-edits";
import type {
	BaseTree,
	PositionKey,
	RepertoireEditEntry,
	RepertoireEditPayload,
} from "#/domain/repertoire-types";
import { replay } from "#/domain/scheduler";
import type { AnswerPayload, Grade } from "#/domain/training-types";
import { CANDIDATES } from "#/domain/types";
import {
	LOG_ENTRY_VERSION,
	type LogEntry,
	PUSH_MAX,
	RESERVE_TARGET,
	type SyncStatus,
} from "#/lib/sync-types";
import { createSyncEngine } from "./engine";
import {
	FakeServer,
	type Faults,
	FaultyTransport,
	type MemoryStore,
	memoryStore,
	NO_FAULTS,
	prng,
	seededId,
} from "./fakes";

const PLAYER = "player-1";
const T0 = Date.parse("2026-12-28T08:00:00.000Z");

interface Device {
	name: string;
	store: MemoryStore;
	transport: FaultyTransport;
	engine: ReturnType<typeof createSyncEngine>;
	/** Every entry this device appended, the ground truth for "lost". */
	made: LogEntry[];
	rand: () => number;
	/** Minutes this device's clock is off, for the wrong-clock edge case. */
	skewMs: number;
}

function device(
	name: string,
	server: FakeServer,
	rand: () => number,
	faults: Faults = NO_FAULTS,
	skewMs = 0,
): Device {
	const store = memoryStore(PLAYER, name);
	const transport = new FaultyTransport(server, rand, faults);
	const engine = createSyncEngine({
		store,
		transport,
		rating: async () => 1500,
		now: () => new Date(T0),
	});
	return { name, store, transport, engine, made: [], rand, skewMs };
}

async function append(
	d: Device,
	kind: LogEntry["kind"],
	payload: LogEntry["payload"],
	atMs: number,
): Promise<LogEntry> {
	const ms = atMs + d.skewMs;
	const entry: LogEntry = {
		id: seededId(ms, d.rand),
		v: LOG_ENTRY_VERSION,
		kind,
		madeAt: new Date(ms).toISOString(),
		deviceId: d.name,
		payload,
	};
	await d.store.appendLog(entry);
	d.made.push(entry);
	return entry;
}

function answer(drillId: string, grade: Grade): AnswerPayload {
	return {
		drillId,
		moves: ["e2e4"],
		ms: 3000,
		solved: grade !== "again",
		grade,
		rule: "none",
	};
}

/** Answer entries grouped per Drill, as AnswerFacts. */
function answersByDrill(entries: readonly LogEntry[]) {
	const by = new Map<
		string,
		{ id: string; drillId: string; madeAt: string; grade: Grade; ms: number }[]
	>();
	for (const e of entries) {
		if (e.kind !== "answer") continue;
		const p = e.payload as AnswerPayload;
		const list = by.get(p.drillId) ?? [];
		list.push({
			id: e.id,
			drillId: p.drillId,
			madeAt: e.madeAt,
			grade: p.grade,
			ms: p.ms,
		});
		by.set(p.drillId, list);
	}
	return by;
}

/** Next date per Drill by `replay` (002), sorted by Drill id. */
function nextDates(entries: readonly LogEntry[]): [string, string][] {
	return [...answersByDrill(entries)]
		.map(
			([id, facts]) =>
				[id, replay(facts).due.toISOString()] as [string, string],
		)
		.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

function keyAfter(...moves: string[]): PositionKey {
	let key = START_KEY;
	for (const uci of moves) {
		const next = childKey(key, uci);
		if (next === null) throw new Error(`illegal ${uci} at ${key}`);
		key = next;
	}
	return key;
}

/** White plays 1.e4, meets 1...e5 with 2.Nf3. */
const BASE: BaseTree = {
	colour: "white",
	builtAt: "2026-12-27T00:00:00Z",
	seq: 1,
	explorer: "used",
	nodes: {
		[START_KEY]: {
			reached: 10,
			results: { w: 5, d: 2, l: 3 },
			ply: 0,
			move: { uci: "e2e4", source: "most_played" },
		},
		[keyAfter("e2e4")]: {
			reached: 10,
			results: { w: 5, d: 2, l: 3 },
			ply: 1,
			replies: [{ uci: "e7e5", source: "games" }],
		},
		[keyAfter("e2e4", "e7e5")]: {
			reached: 8,
			results: { w: 4, d: 2, l: 2 },
			ply: 2,
			move: { uci: "g1f3", source: "most_played" },
		},
	},
};

function trees(entries: readonly LogEntry[]) {
	const edits: RepertoireEditEntry[] = entries
		.filter((e) => e.kind === "repertoire_edit")
		.map((e) => ({
			id: e.id,
			madeAt: e.madeAt,
			payload: e.payload as RepertoireEditPayload,
		}));
	return effectiveTrees({ bases: [BASE], edits });
}

function ids(entries: readonly { id: string }[]): string[] {
	return entries.map((e) => e.id).sort();
}

describe("sync engine", () => {
	test("004 US2.2 log.merge-by-id: an upload cut half way and sent again leaves each Answer once on the server", async () => {
		const server = new FakeServer();
		const phone = device("phone", server, prng(22));
		for (let i = 0; i < 40; i++) {
			await append(
				phone,
				"answer",
				answer(`m:${i % 7}`, "good"),
				T0 + i * 60_000,
			);
		}
		phone.transport.faults = { ...NO_FAULTS, cut: 1 };
		const cut = await phone.engine.syncOnce();
		expect(cut.state).toBe("offline");
		expect(cut.unsent).toBe(40);
		// The server kept the first half of the batch the line cut.
		expect(server.entries.length).toBe(20);

		phone.transport.faults = { ...NO_FAULTS, repeat: 1 };
		const resent = await phone.engine.syncOnce();
		expect(resent.state).toBe("idle");
		expect(resent.unsent).toBe(0);
		expect(server.entries.length).toBe(40);
		expect(ids(server.entries)).toEqual(ids(phone.made));
		expect(new Set(ids(server.entries)).size).toBe(40);
	});

	test("004 US2.3 log.all-devices: a phone and a tablet that trained offline both hold every Answer of both after reconnecting, as does the server", async () => {
		const server = new FakeServer();
		const phone = device("phone", server, prng(23));
		const tablet = device("tablet", server, prng(230));
		phone.transport.offline = true;
		tablet.transport.offline = true;
		for (let i = 0; i < 12; i++) {
			await append(
				phone,
				"answer",
				answer(`m:${i % 4}`, "good"),
				T0 + i * 60_000,
			);
			await append(
				tablet,
				"answer",
				answer(`m:${(i + 2) % 5}`, "hard"),
				T0 + i * 61_000,
			);
		}
		expect((await phone.engine.syncOnce()).state).toBe("offline");
		expect((await tablet.engine.syncOnce()).state).toBe("offline");
		expect(server.entries.length).toBe(0);

		phone.transport.offline = false;
		tablet.transport.offline = false;
		await phone.engine.syncOnce();
		await tablet.engine.syncOnce();
		// The phone hears the tablet's Answers on its next pull (a realtime
		// invalidate of ["sync"] or the 60 s tick).
		await phone.engine.syncOnce();

		const all = ids([...phone.made, ...tablet.made]);
		expect(ids(server.entries)).toEqual(all);
		expect(ids(phone.store.entries())).toEqual(all);
		expect(ids(tablet.store.entries())).toEqual(all);
		expect(
			tablet.store
				.entries()
				.filter((e) => !e.own)
				.every((e) => e.state === "sent"),
		).toBe(true);
	});

	test("004 US2.4 replay.same-everywhere: the phone, the tablet and the server give each Drill the same next date", async () => {
		const server = new FakeServer();
		const phone = device("phone", server, prng(24));
		// A tablet whose clock is 7 minutes fast still agrees with everyone.
		const tablet = device("tablet", server, prng(240), NO_FAULTS, 7 * 60_000);
		const grades: Grade[] = ["again", "hard", "good"];
		for (let i = 0; i < 30; i++) {
			const d = i % 2 === 0 ? phone : tablet;
			await append(
				d,
				"answer",
				answer(`m:${i % 3}`, grades[i % 3] as Grade),
				T0 + i * 3_600_000,
			);
		}
		await phone.engine.syncOnce();
		await tablet.engine.syncOnce();
		await phone.engine.syncOnce();

		const onServer = nextDates(server.entries);
		expect(onServer.length).toBe(3);
		expect(nextDates(phone.store.entries())).toEqual(onServer);
		expect(nextDates(tablet.store.entries())).toEqual(onServer);
	});

	test("004 US2.6 edits.later-wins: the same move edited on two devices offline ends as the later edit on every device", async () => {
		const server = new FakeServer();
		const phone = device("phone", server, prng(26));
		const tablet = device("tablet", server, prng(260));
		const nf3 = keyAfter("e2e4", "e7e5");
		await append(
			phone,
			"repertoire_edit",
			{ colour: "white", positionKey: nf3, op: "replace", uci: "f1c4" },
			T0,
		);
		await append(
			tablet,
			"repertoire_edit",
			{ colour: "white", positionKey: nf3, op: "replace", uci: "b1c3" },
			T0 + 60_000,
		);
		// The later edit reaches the server first, so arrival order cannot
		// be what decides.
		await tablet.engine.syncOnce();
		await phone.engine.syncOnce();
		await tablet.engine.syncOnce();

		for (const entries of [
			server.entries,
			phone.store.entries(),
			tablet.store.entries(),
		]) {
			const [white] = trees(entries);
			expect(white?.nodes[nf3]?.move).toEqual({ uci: "b1c3", source: "edit" });
		}
	});

	test("004 safety.keep-unsent: a 401 keeps every unsent entry and the next sync after sign-in sends them", async () => {
		const server = new FakeServer();
		const phone = device("phone", server, prng(401));
		for (let i = 0; i < 5; i++) {
			await append(phone, "answer", answer("m:1", "good"), T0 + i * 1000);
		}
		server.signedIn = false;
		const out = await phone.engine.syncOnce();
		expect(out.state).toBe("signed_out");
		expect(out.unsent).toBe(5);
		expect(phone.store.entries().every((e) => e.state === "unsent")).toBe(true);

		server.signedIn = true;
		const back = await phone.engine.syncOnce();
		expect(back.state).toBe("idle");
		expect(back.unsent).toBe(0);
		expect(ids(server.entries)).toEqual(ids(phone.made));
	});

	test("004 log.pending-count: the status counts unsent entries while offline and reaches zero once sent", async () => {
		const server = new FakeServer();
		const phone = device("phone", server, prng(25));
		phone.transport.offline = true;
		const seen: SyncStatus[] = [];
		phone.engine.subscribe((s) => seen.push(s));
		for (let i = 0; i < 3; i++) {
			await append(phone, "answer", answer("m:1", "good"), T0 + i);
		}
		expect((await phone.engine.refresh()).unsent).toBe(3);
		expect((await phone.engine.syncOnce()).state).toBe("offline");
		expect(phone.engine.status().unsent).toBe(3);
		phone.transport.offline = false;
		const s = await phone.engine.syncOnce();
		expect(s).toMatchObject({
			state: "idle",
			unsent: 0,
			lastSyncAt: new Date(T0).toISOString(),
		});
		expect(seen.some((x) => x.state === "syncing")).toBe(true);
	});

	test("004 log.auto-send: a batch over PUSH_MAX goes in several pushes in one pass", async () => {
		const server = new FakeServer();
		const phone = device("phone", server, prng(500));
		for (let i = 0; i < PUSH_MAX + 20; i++) {
			await append(phone, "answer", answer(`m:${i % 50}`, "good"), T0 + i);
		}
		const s = await phone.engine.syncOnce();
		expect(s.unsent).toBe(0);
		expect(server.pushCalls).toBe(2);
		expect(server.entries.length).toBe(PUSH_MAX + 20);
	});

	test("004 refused entries are set aside and the rest of the batch is still sent", async () => {
		const server = new FakeServer();
		const phone = device("phone", server, prng(400));
		const made: LogEntry[] = [];
		for (let i = 0; i < 6; i++) {
			made.push(await append(phone, "answer", answer("m:1", "good"), T0 + i));
		}
		server.refuse.add(made[2]?.id ?? "");
		const s = await phone.engine.syncOnce();
		expect(s).toMatchObject({ state: "idle", unsent: 0, rejected: 1 });
		expect(server.entries.length).toBe(5);
		expect(phone.store.entries().find((e) => e.id === made[2]?.id)?.state).toBe(
			"rejected",
		);
	});

	test("004 a 409 stops with upgrade and keeps the entries", async () => {
		const server = new FakeServer();
		const phone = device("phone", server, prng(409));
		await append(phone, "answer", answer("m:1", "good"), T0);
		await phone.store.appendLog({
			...(phone.made[0] as LogEntry),
			id: seededId(T0 + 1, phone.rand),
			v: LOG_ENTRY_VERSION + 1,
		});
		const s = await phone.engine.syncOnce();
		expect(s).toMatchObject({ state: "upgrade", unsent: 2 });
		expect(server.entries.length).toBe(0);
	});

	test("004 a push the server cannot take still lets the pass pull, and keeps the entries", async () => {
		const server = new FakeServer();
		const tablet = device("tablet", server, prng(500));
		const sent = await append(tablet, "answer", answer("m:2", "good"), T0);
		await tablet.engine.syncOnce();
		const phone = device("phone", server, prng(501));
		await append(phone, "answer", answer("m:1", "good"), T0 + 1);
		await phone.store.appendLog({
			...(phone.made[0] as LogEntry),
			id: seededId(T0 + 2, phone.rand),
			v: LOG_ENTRY_VERSION + 1,
		});
		const s = await phone.engine.syncOnce();
		expect(s).toMatchObject({ state: "upgrade", unsent: 2 });
		expect(phone.store.entries().some((e) => e.id === sent.id)).toBe(true);
	});

	test("004 settings.logged: a pulled setting tells the views the Player's settings changed, a pulled Answer does not", async () => {
		const server = new FakeServer();
		const tablet = device("tablet", server, prng(600));
		const phone = device("phone", server, prng(601));
		await phone.engine.syncOnce();
		const seen: { settings: boolean }[] = [];
		const watched = createSyncEngine({
			store: phone.store,
			transport: phone.transport,
			rating: async () => 1500,
			now: () => new Date(T0),
			onChange: (c) => seen.push(c),
		});
		await append(tablet, "answer", answer("m:1", "good"), T0);
		await tablet.engine.syncOnce();
		await watched.syncOnce();
		expect(seen.at(-1)).toEqual({ settings: false });
		await append(
			tablet,
			"setting",
			{ key: "focus_override", value: "endgame" },
			T0 + 1,
		);
		await tablet.engine.syncOnce();
		await watched.syncOnce();
		expect(seen.at(-1)).toEqual({ settings: true });
	});

	test("004 mirror.incremental: a paged pull resumes from the stored pass and ends at the cursor", async () => {
		const server = new FakeServer();
		server.pageSize = 7;
		const tablet = device("tablet", server, prng(70));
		for (let i = 0; i < 30; i++) {
			await append(tablet, "answer", answer(`m:${i % 4}`, "good"), T0 + i);
		}
		await tablet.engine.syncOnce();
		const phone = device("phone", server, prng(71));
		server.pullCalls.length = 0;
		await phone.engine.syncOnce();
		// 30 entries and 4 drill rows over pages of 7.
		expect(server.pullCalls.length).toBe(5);
		expect(server.pullCalls[0]).toMatchObject({ cursor: 0 });
		expect(server.pullCalls[0]?.after).toBeUndefined();
		expect(server.pullCalls[1]).toMatchObject({
			cursor: 0,
			passXmin: 34,
			after: 7,
		});
		const meta = await phone.store.meta();
		expect(meta).toMatchObject({
			cursor: 34,
			head: 34,
			passXmin: null,
			after: null,
		});
		expect(phone.store.rows.size).toBe(4);
		expect(ids(phone.store.entries())).toEqual(ids(tablet.made));
	});

	test("004 mirror.puzzle-reserve: each candidate short of puzzles is topped up after the pull", async () => {
		const server = new FakeServer();
		server.puzzlesLeft = 150;
		const phone = device("phone", server, prng(200));
		await phone.engine.syncOnce();
		for (const c of CANDIDATES) {
			expect(phone.store.reserve.get(c)?.ids.size).toBe(150);
			expect(phone.store.reserve.get(c)?.exhausted).toBe(true);
		}
		// Exhausted candidates are not asked again.
		const asked: string[] = [];
		const orig = server.puzzles.bind(server);
		server.puzzles = (r) => {
			asked.push(r.candidate);
			return orig(r);
		};
		await phone.engine.syncOnce();
		expect(asked).toEqual([]);
		expect(RESERVE_TARGET).toBe(200);
	});

	test("004 mirror.puzzle-reserve: a later candidate's request lists the puzzles an earlier candidate got in the same pass", async () => {
		const server = new FakeServer();
		const phone = device("phone", server, prng(201));
		const haves: string[][] = [];
		const orig = server.puzzles.bind(server);
		server.puzzles = (r) => {
			haves.push([...r.have]);
			return orig(r);
		};
		await phone.engine.syncOnce();
		expect(haves.length).toBe(CANDIDATES.length);
		expect(haves[0]).toEqual([]);
		const first = [...(phone.store.reserve.get("missed_wins")?.ids ?? [])];
		expect(first.length).toBe(RESERVE_TARGET);
		for (const have of haves.slice(1))
			expect(have).toEqual(expect.arrayContaining(first));
	});

	test("004 a sync asked for during a pass runs once more and sends what was appended meanwhile", async () => {
		const server = new FakeServer();
		const phone = device("phone", server, prng(3));
		await append(phone, "answer", answer("m:1", "good"), T0);
		const first = phone.engine.syncOnce();
		await append(phone, "answer", answer("m:2", "good"), T0 + 1);
		const second = phone.engine.syncOnce();
		expect(second).toBe(first);
		expect((await first).unsent).toBe(0);
		expect(server.entries.length).toBe(2);
	});

	test("004 outcome.no-lost-answers outcome.same-dates: 1,000 seeded runs of two devices over a lossy line keep every entry once and agree on every date", async () => {
		const RUNS = 1000;
		const base = Number(process.env.SYNC_SEED ?? 20261229);
		const drills = ["m:a", "m:b", "m:c", "p:x", "o:y"];
		const slots = [START_KEY, keyAfter("e2e4", "e7e5")];
		const moves: Record<string, string[]> = {
			[START_KEY]: ["d2d4", "c2c4", "g1f3", "e2e4"],
			[keyAfter("e2e4", "e7e5")]: ["f1c4", "b1c3", "g1f3", "d2d4"],
		};
		const grades: Grade[] = ["again", "hard", "good"];
		for (let run = 0; run < RUNS; run++) {
			const seed = base + run;
			try {
				const rand = prng(seed);
				const server = new FakeServer();
				server.pageSize = 1 + Math.floor(rand() * 6);
				const lossy = (): Faults => ({
					drop: rand() * 0.3,
					cut: rand() * 0.3,
					lostReply: rand() * 0.3,
					repeat: rand() * 0.3,
					stale: rand() * 0.3,
				});
				const devices = [
					device("phone", server, prng(seed * 2 + 1), lossy(), 0),
					device(
						"tablet",
						server,
						prng(seed * 2 + 2),
						lossy(),
						Math.floor(rand() * 600_000) - 300_000,
					),
				];
				let clock = T0;
				const steps = 20 + Math.floor(rand() * 30);
				for (let s = 0; s < steps; s++) {
					const d = devices[Math.floor(rand() * 2)] as Device;
					clock += Math.floor(rand() * 4 * 3_600_000);
					const r = rand();
					if (r < 0.45) {
						const drill = drills[Math.floor(rand() * drills.length)] as string;
						await append(
							d,
							"answer",
							answer(drill, grades[Math.floor(rand() * 3)] as Grade),
							clock,
						);
					} else if (r < 0.6) {
						const slot = slots[Math.floor(rand() * slots.length)] as string;
						const options = moves[slot] as string[];
						await append(
							d,
							"repertoire_edit",
							{
								colour: "white",
								positionKey: slot,
								op: "replace",
								uci: options[Math.floor(rand() * options.length)] as string,
							},
							clock,
						);
					} else if (r < 0.7) {
						d.transport.offline = !d.transport.offline;
					} else if (r < 0.74) {
						server.signedIn = !server.signedIn;
					} else {
						await d.engine.syncOnce();
					}
				}
				// Everyone reconnects on a clean line and syncs until quiet.
				server.signedIn = true;
				for (const d of devices) {
					d.transport.offline = false;
					d.transport.faults = NO_FAULTS;
				}
				for (let round = 0; round < 2; round++) {
					for (const d of devices) {
						const st = await d.engine.syncOnce();
						expect(st.state).toBe("idle");
					}
				}

				const made = ids(devices.flatMap((d) => d.made));
				expect(new Set(made).size).toBe(made.length);
				expect(ids(server.entries)).toEqual(made);
				const dates = nextDates(server.entries);
				const tree = trees(server.entries);
				for (const d of devices) {
					const held = d.store.entries();
					expect(ids(held)).toEqual(made);
					expect(held.every((e) => e.state === "sent")).toBe(true);
					expect(nextDates(held)).toEqual(dates);
					expect(trees(held)).toEqual(tree);
				}
			} catch (err) {
				throw new Error(
					`sync property failed at seed ${seed} (rerun with SYNC_SEED=${seed}): ${String(err)}`,
				);
			}
		}
	}, 60_000);
});
