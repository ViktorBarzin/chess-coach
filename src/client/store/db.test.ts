import "fake-indexeddb/auto";

import { afterEach, describe, expect, test } from "bun:test";

import type { PuzzleInfo } from "#/domain/training-types";
import type {
	Change,
	DrillRow,
	LogEntry,
	PullResponse,
} from "#/lib/sync-types";

import {
	dbName,
	deleteDeviceStore,
	forgetPlayer,
	knownPlayer,
	LEGACY_DEVICE_KEY,
	type OpenDeviceStore,
	openDeviceStore,
	rememberPlayer,
	SCHEMA_VERSION,
} from "./db";
import { FIXTURE_EXPECT, FIXTURES } from "./fixtures";

let n = 0;
const player = () => `player-${++n}-${crypto.randomUUID()}`;
const open: OpenDeviceStore[] = [];
async function openStore(playerId = player(), now?: () => Date) {
	const s = await openDeviceStore(playerId, now ? { now } : {});
	open.push(s);
	return s;
}
afterEach(() => {
	for (const s of open.splice(0)) s.close();
	localStorage.clear();
});

let e = 0;
function entry(over: Partial<LogEntry> = {}): LogEntry {
	e += 1;
	return {
		id: `00000000-0000-4000-8000-${String(e).padStart(12, "0")}`,
		v: 1,
		kind: "answer",
		madeAt: "2026-12-28T10:00:00.000Z",
		deviceId: "this-device",
		payload: {
			drillId: "m:g1:10",
			moves: ["g1f3"],
			ms: 4000,
			solved: true,
			grade: "good",
			rule: "none",
		},
		...over,
	};
}

function drill(id: string, over: Partial<DrillRow> = {}): DrillRow {
	return {
		id,
		kind: "mistake",
		source: { kind: "mistake", gameId: "g1", ply: 10 },
		area: "middlegame",
		phase: "middlegame",
		addedAt: "2026-12-20T12:00:00.000Z",
		retiredAt: null,
		puzzle: null,
		...over,
	};
}

function page(over: Partial<PullResponse> = {}): PullResponse {
	return {
		changes: [],
		entries: [],
		cursor: 0,
		head: 0,
		more: false,
		pass: null,
		...over,
	};
}

const row = (seq: number, d: DrillRow): Change => ({
	table: "drill",
	key: d.id,
	seq,
	row: d,
});

describe("device store", () => {
	test("004 US1.3 log.saved-after-disk: appendLog resolves only after a strict-durability commit, and the entry survives a reopen", async () => {
		const proto = IDBDatabase.prototype as unknown as {
			transaction: (...a: unknown[]) => IDBTransaction;
		};
		const original = proto.transaction;
		const seen: { durability: unknown; committed: boolean }[] = [];
		proto.transaction = function (this: IDBDatabase, ...args: unknown[]) {
			const tx = original.apply(this, args);
			const mode = args[1];
			if (mode === "readwrite") {
				const rec = {
					durability: (args[2] as { durability?: string } | undefined)
						?.durability,
					committed: false,
				};
				seen.push(rec);
				tx.addEventListener("complete", () => {
					rec.committed = true;
				});
			}
			return tx;
		};
		const id = player();
		const s = await openStore(id);
		const a = entry();
		try {
			seen.length = 0;
			await s.appendLog(a);
		} finally {
			proto.transaction = original;
		}
		expect(seen).toEqual([{ durability: "strict", committed: true }]);

		s.close();
		const again = await openStore(id);
		expect(await again.unsent(10)).toEqual([a]);
		expect(await again.counts()).toEqual({ unsent: 1, rejected: 0 });
	});

	test("004 log.append-only log.merge-by-id: appending an id the device holds changes nothing", async () => {
		const s = await openStore();
		const a = entry();
		await s.appendLog(a);
		await s.appendLog({ ...a, madeAt: "2027-01-01T00:00:00.000Z" });
		await s.markSent([a.id]);
		await s.appendLog(a);
		const { log } = await s.snapshot();
		expect(log).toHaveLength(1);
		expect(log[0]).toMatchObject({ madeAt: a.madeAt, state: "sent" });
	});

	test("004 log.device-ids: the device id is a UUID kept across opens and Players, taken over from the pre-004 key", async () => {
		const s = await openStore();
		const { deviceId } = await s.meta();
		expect(deviceId).toMatch(/^[0-9a-f-]{36}$/);
		const id = player();
		const first = await openStore(id);
		const kept = (await first.meta()).deviceId;
		first.close();
		expect((await (await openStore(id)).meta()).deviceId).toBe(kept);

		localStorage.setItem(LEGACY_DEVICE_KEY, "legacy-device");
		const migrated = await openStore();
		expect((await migrated.meta()).deviceId).toBe("legacy-device");
	});

	test("004 log.auto-send: unsent lists own unsent entries by (madeAt, id); sent and rejected leave it", async () => {
		const s = await openStore();
		const late = entry({ madeAt: "2026-12-28T12:00:00.000+02:00" });
		const early = entry({ madeAt: "2026-12-28T10:30:00.000Z" });
		const tieB = entry({ id: "00000000-0000-4000-8000-ffffffffffff" });
		const tieA = entry({ id: "00000000-0000-4000-8000-aaaaaaaaaaaa" });
		for (const x of [late, early, tieB, tieA]) await s.appendLog(x);
		// 12:00+02:00 is 10:00Z, tying with the two below; ids break the tie.
		expect((await s.unsent(10)).map((x) => x.id)).toEqual([
			late.id,
			tieA.id,
			tieB.id,
			early.id,
		]);
		expect(await s.unsent(2)).toHaveLength(2);
		await s.markSent([tieA.id]);
		await s.markRejected([{ id: tieB.id, reason: "not a Drill" }]);
		expect(await s.counts()).toEqual({ unsent: 2, rejected: 1 });
		const { log } = await s.snapshot();
		expect(log.find((x) => x.id === tieB.id)).toMatchObject({
			state: "rejected",
			reason: "not a Drill",
		});
	});

	test("004 mirror.incremental: applyPull is idempotent and order-safe, an older seq never overwrites a newer one", async () => {
		const s = await openStore(player(), () => new Date("2026-12-28T12:00:00Z"));
		const newer = page({
			changes: [
				row(9, drill("m:g1:10", { retiredAt: "2026-12-28T00:00:00.000Z" })),
			],
			cursor: 9,
			head: 9,
		});
		const older = page({
			changes: [row(5, drill("m:g1:10"))],
			cursor: 5,
			head: 9,
		});
		await s.applyPull(newer);
		await s.applyPull(newer);
		await s.applyPull(older);
		const snap = await s.snapshot();
		expect(snap.drills).toEqual([
			{
				...drill("m:g1:10", { retiredAt: "2026-12-28T00:00:00.000Z" }),
				seq: 9,
			},
		] as never);
		expect(snap.meta).toMatchObject({
			seenSeq: 9,
			head: 9,
			lastSyncAt: "2026-12-28T12:00:00.000Z",
		});
	});

	test("004 mirror.incremental: a page with more keeps the cursor and stores the pass; the last page sets the cursor", async () => {
		const s = await openStore();
		await s.applyPull(
			page({
				changes: [row(3, drill("m:g1:10"))],
				cursor: 0,
				head: 8,
				more: true,
				pass: { xmin: 77, after: 3 },
			}),
		);
		expect(await s.meta()).toMatchObject({
			cursor: 0,
			head: 8,
			seenSeq: 3,
			passXmin: 77,
			after: 3,
			lastSyncAt: null,
		});
		await s.applyPull(
			page({ changes: [row(8, drill("m:g1:12"))], cursor: 8, head: 8 }),
		);
		expect(await s.meta()).toMatchObject({
			cursor: 8,
			seenSeq: 8,
			passXmin: null,
			after: null,
		});
	});

	test("004 mirror.incremental: a tombstone deletes the row, and a stale copy of the row does not bring it back", async () => {
		const s = await openStore();
		const d = drill("m:g1:10");
		await s.applyPull(page({ changes: [row(4, d)], cursor: 4 }));
		await s.applyPull(
			page({
				changes: [{ table: "drill", key: d.id, seq: 6, deleted: true }],
				cursor: 6,
			}),
		);
		expect((await s.snapshot()).drills).toEqual([]);
		await s.applyPull(page({ changes: [row(4, d)], cursor: 4 }));
		expect((await s.snapshot()).drills).toEqual([]);
		await s.applyPull(page({ changes: [row(7, d)], cursor: 7 }));
		expect((await s.snapshot()).drills).toHaveLength(1);
	});

	test("004 log.all-devices: other devices' entries arrive as sent and not own; an own unsent entry pulled back becomes sent", async () => {
		const s = await openStore();
		const { deviceId } = await s.meta();
		const mine = entry({ deviceId });
		await s.appendLog(mine);
		const theirs = entry({ deviceId: "tablet" });
		await s.applyPull(
			page({
				entries: [
					{ ...mine, seq: 11 },
					{ ...theirs, seq: 12 },
				],
				cursor: 12,
			}),
		);
		const { log } = await s.snapshot();
		expect(log.find((x) => x.id === theirs.id)).toEqual({
			...theirs,
			state: "sent",
			own: false,
			seq: 12,
		});
		expect(log.find((x) => x.id === mine.id)).toMatchObject({
			state: "sent",
			own: true,
			seq: 11,
		});
		expect(await s.counts()).toEqual({ unsent: 0, rejected: 0 });
	});

	test("004 safety.keep-unsent: two Players on one device never share a database, and forgetting a Player keeps theirs", async () => {
		const alice = player();
		const bob = player();
		const a = await openStore(alice);
		const b = await openStore(bob);
		await a.appendLog(entry());
		expect(await b.counts()).toEqual({ unsent: 0, rejected: 0 });
		expect((await b.snapshot()).playerId).toBe(bob);

		rememberPlayer(alice);
		expect(knownPlayer()).toBe(alice);
		forgetPlayer();
		expect(knownPlayer()).toBeNull();
		a.close();
		expect(await (await openStore(alice)).counts()).toEqual({
			unsent: 1,
			rejected: 0,
		});
	});

	test("004 log.append-only: deleteDeviceStore removes the Player's whole database, even with a tab open", async () => {
		const id = player();
		const s = await openStore(id);
		await s.appendLog(entry());
		await deleteDeviceStore(id);
		const names = (await indexedDB.databases()).map((d) => d.name);
		expect(names).not.toContain(dbName(id));
		expect(await (await openStore(id)).counts()).toEqual({
			unsent: 0,
			rejected: 0,
		});
	});

	test("004 offline.full-training: a snapshot is reused until a write in any tab of the Player", async () => {
		const id = player();
		const tab1 = await openStore(id);
		const tab2 = await openStore(id);
		const first = await tab1.snapshot();
		expect(await tab1.snapshot()).toBe(first);
		await tab2.appendLog(entry());
		const second = await tab1.snapshot();
		expect(second).not.toBe(first);
		expect(second.log).toHaveLength(1);
		// Queries that ask at the same time after a write share one read.
		await tab2.appendLog(entry());
		const [a, b] = await Promise.all([tab1.snapshot(), tab1.snapshot()]);
		expect(a).toBe(b);
	});

	test("004 mirror.puzzle-reserve: reserveNeeds evicts puzzles off the rating band or already a Drill, and needs the rest up to 200", async () => {
		const s = await openStore();
		const p = (id: string, rating: number): PuzzleInfo => ({
			id,
			fen: "8/8/8/8/8/8/8/8 w - - 0 1",
			moves: ["a1a2"],
			rating,
			themes: ["endgame"],
		});
		await s.addReserve(
			"endgame",
			[p("a", 1500), p("b", 1700), p("c", 1500)],
			true,
		);
		await s.applyPull(
			page({
				changes: [
					row(
						2,
						drill("p:c", {
							kind: "puzzle",
							source: { kind: "puzzle", puzzleId: "c" },
						}),
					),
				],
			}),
		);
		const { have, needs } = await s.reserveNeeds(1500);
		expect(have).toEqual(["a"]);
		const endgame = needs.find((x) => x.candidate === "endgame");
		expect(endgame).toEqual({
			candidate: "endgame",
			need: 199,
			exhausted: false,
		});
		expect(needs).toHaveLength(6);
		expect((await s.snapshot()).reserve.map((x) => x.id)).toEqual(["a"]);

		await s.addReserve("endgame", [], true);
		expect(
			(await s.reserveNeeds(1500)).needs.find((x) => x.candidate === "endgame")
				?.exhausted,
		).toBe(true);
		// Ready Offline reads the run-out candidates from the snapshot.
		expect((await s.snapshot()).reserveExhausted).toEqual(["endgame"]);
		expect(
			(await s.reserveNeeds(1600)).needs.find((x) => x.candidate === "endgame")
				?.exhausted,
		).toBe(false);
		expect((await s.snapshot()).reserveExhausted).toEqual([]);
	});
});

describe("004 safety.version-upgrade", () => {
	for (const version of Object.keys(FIXTURES).map(Number)) {
		test(`004 safety.version-upgrade: a database written at version ${version} opens at version ${SCHEMA_VERSION} with everything readable`, async () => {
			const id = player();
			await FIXTURES[version]?.(id);
			const s = await openStore(id);
			const meta = await s.meta();
			expect(meta).toMatchObject({
				deviceId: FIXTURE_EXPECT.deviceId,
				cursor: FIXTURE_EXPECT.cursor,
				schemaVersion: SCHEMA_VERSION,
			});
			const snap = await s.snapshot();
			expect(snap.log.map((x) => x.id)).toEqual([...FIXTURE_EXPECT.logIds]);
			expect(snap.drills.map((x) => x.id)).toEqual([
				...FIXTURE_EXPECT.drillIds,
			]);
			expect(snap.games.map((x) => x.gameId)).toEqual([
				...FIXTURE_EXPECT.gameIds,
			]);
			expect(snap.reserve.map((x) => x.id)).toEqual([
				...FIXTURE_EXPECT.reserveIds,
			]);
			expect((await s.unsent(10)).map((x) => x.id)).toEqual([
				...FIXTURE_EXPECT.logIds,
			]);
			// The upgraded store still writes.
			await s.appendLog(entry());
			expect(await s.counts()).toEqual({ unsent: 2, rejected: 0 });
		});
	}
});
