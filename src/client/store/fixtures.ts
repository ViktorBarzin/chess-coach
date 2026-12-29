/**
 * Databases as earlier app versions wrote them (`safety.version-upgrade`).
 * Each case builds its version with only the migrations up to it and writes
 * records in that version's layout by hand, so a layout change in a later
 * version must still read them. When SCHEMA_VERSION moves to N, add case N
 * here; never edit an old case. Only *.test.ts files import this.
 */
import { openDB } from "idb";

import { dbName, MIGRATIONS, type ReplicaDB } from "./db";

export const FIXTURE_DEVICE = "fixture-device";
export const FIXTURE_ENTRY = "00000000-0000-4000-8000-0000000000f1";

/** The fixture's contents, as any later version must read them. */
export const FIXTURE_EXPECT = {
	deviceId: FIXTURE_DEVICE,
	cursor: 42,
	logIds: [FIXTURE_ENTRY],
	drillIds: ["p:00008"],
	gameIds: ["g1"],
	reserveIds: ["00009"],
} as const;

const PUZZLE = {
	id: "00008",
	fen: "r6k/pp2r2p/4Rp1Q/3p4/8/1N1P2R1/PqP2bPP/7K b - - 0 24",
	moves: ["f2g3", "e6e7", "b2b1", "b3c1"],
	rating: 1500,
	themes: ["crushing", "middlegame"],
};

type Writer = (playerId: string) => Promise<void>;

export const FIXTURES: Record<number, Writer> = {
	1: async (playerId) => {
		const db = await openDB<ReplicaDB>(dbName(playerId), 1, {
			upgrade: (d, oldVersion, _newVersion, tx) => {
				for (let v = oldVersion + 1; v <= 1; v++) MIGRATIONS[v]?.(d, tx);
			},
		});
		const tx = db.transaction(db.objectStoreNames, "readwrite");
		const meta = tx.objectStore("meta");
		for (const [k, v] of Object.entries({
			playerId,
			deviceId: FIXTURE_DEVICE,
			cursor: 42,
			head: 42,
			seenSeq: 42,
			lastSyncAt: "2026-12-28T10:00:00.000Z",
			schemaVersion: 1,
			persisted: true,
			passXmin: null,
			after: null,
			writeStamp: 7,
		}))
			await meta.put(v, k);
		await tx.objectStore("log").put({
			id: FIXTURE_ENTRY,
			v: 1,
			kind: "answer",
			madeAt: "2026-12-28T09:00:00.000+01:00",
			deviceId: FIXTURE_DEVICE,
			payload: {
				drillId: "p:00008",
				moves: ["e6e7"],
				ms: 3000,
				solved: true,
				grade: "good",
				rule: "none",
			},
			state: "unsent",
			own: true,
			seq: null,
		});
		await tx.objectStore("drills").put(
			{
				id: "p:00008",
				kind: "puzzle",
				source: { kind: "puzzle", puzzleId: "00008" },
				area: null,
				phase: "middlegame",
				addedAt: "2026-12-27T08:00:00.000Z",
				retiredAt: null,
				puzzle: PUZZLE,
				seq: 40,
			},
			"p:00008",
		);
		await tx.objectStore("games").put(
			{
				gameId: "g1",
				username: "alice",
				colour: "white",
				source: "backfill",
				game: {
					url: "https://www.chess.com/game/live/1",
					white: "alice",
					black: "bob",
					whiteRating: 1500,
					blackRating: 1490,
					timeClass: "blitz",
					timeControl: "180",
					endTime: "2026-12-20T12:00:00.000Z",
					whiteResult: "win",
					blackResult: "resigned",
				},
				analysis: { state: "done", derivedAt: "2026-12-20T12:05:00.000Z" },
				flag: { peakWin: 80, missedWin: false, result: "win" },
				mistakes: [],
				seq: 41,
			},
			"g1",
		);
		await tx.objectStore("accounts").put(
			{
				username: "alice",
				active: true,
				linkedAt: "2026-12-01T00:00:00.000Z",
				setAsideAt: null,
				backfillState: "done",
				lastCheckAt: null,
				seq: 42,
			},
			"alice",
		);
		await tx
			.objectStore("puzzles")
			.put({ ...PUZZLE, id: "00009", candidate: "middlegame" });
		await tx.done;
		db.close();
	},
};
