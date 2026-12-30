import { describe, expect, test } from "bun:test";

import type { PuzzleInfo } from "#/domain/training-types";
import type { DeviceMeta, StoredLogEntry } from "#/lib/sync-types";

import { type ReplicaSnapshot, settingsOf, trainingViewOf } from "./views";

const NOW = new Date("2026-12-28T12:00:00Z");

function setting(
	id: string,
	key: string,
	value: unknown,
	madeAt: string,
	state: StoredLogEntry["state"] = "sent",
): StoredLogEntry {
	return {
		id,
		v: 1,
		kind: "setting",
		madeAt,
		deviceId: "phone",
		payload: { key, value },
		state,
		own: true,
		seq: null,
	};
}

function puzzle(id: string): PuzzleInfo {
	return {
		id,
		fen: "8/8/8/8/8/8/8/K6k w - - 0 1",
		moves: ["a1a2"],
		rating: 1500,
		themes: ["endgame"],
	};
}

function snapshot(over: Partial<ReplicaSnapshot> = {}): ReplicaSnapshot {
	return {
		playerId: "p1",
		meta: {} as DeviceMeta,
		drills: [],
		games: [],
		bases: [],
		weeks: [],
		accounts: [],
		appSettings: {
			"weakness.rushed_s": { blitz: 2, rapid: 5 },
			"weakness.time_trouble_share": 0.1,
			"weakness.winning_line": 70,
		},
		log: [],
		reserve: [],
		reserveExhausted: [],
		...over,
	};
}

describe("replica views", () => {
	test("004 settings.logged: the latest change per key wins by (madeAt, id) whatever the offset or arrival order, and a refused change never counts", () => {
		const log = [
			setting("b", "new_limit", 12, "2026-12-28T12:00:00.000+02:00"),
			setting("a", "new_limit", 9, "2026-12-28T10:00:00.000Z"),
			setting("c", "focus_override", "endgame", "2026-12-28T09:00:00.000Z"),
			setting("d", "focus_override", null, "2026-12-28T09:30:00.000Z"),
			setting(
				"e",
				"time_zone",
				"Asia/Tokyo",
				"2026-12-29T00:00:00.000Z",
				"rejected",
			),
		];
		expect(settingsOf(log)).toEqual({
			timeZone: "UTC",
			focusOverride: null,
			targetRating: { blitz: null, rapid: null },
			newLimit: 12,
			reminderTime: null,
			gameNotifications: true,
		});
		expect(settingsOf([])).toMatchObject({ timeZone: "UTC", newLimit: 10 });
	});

	test("004 mirror.puzzle-reserve: the pool is puzzle Drills' puzzles plus reserve puzzles not a Drill before today", () => {
		const s = snapshot({
			drills: [
				{
					id: "p:today",
					kind: "puzzle",
					source: { kind: "puzzle", puzzleId: "today" },
					area: null,
					phase: "endgame",
					addedAt: "2026-12-28T08:00:00.000Z",
					retiredAt: null,
					puzzle: puzzle("today"),
				},
				{
					id: "p:old",
					kind: "puzzle",
					source: { kind: "puzzle", puzzleId: "old" },
					area: null,
					phase: "endgame",
					addedAt: "2026-12-20T08:00:00.000Z",
					retiredAt: "2026-12-21T08:00:00.000Z",
					puzzle: puzzle("old"),
				},
			],
			reserve: [
				{ ...puzzle("fresh"), candidate: "endgame" },
				{ ...puzzle("old"), candidate: "endgame" },
				{ ...puzzle("today"), candidate: "endgame" },
			],
		});
		const view = trainingViewOf(s, NOW);
		expect(view.puzzles.map((p) => p.id)).toEqual(["today", "fresh"]);
		expect(view.puzzles[1]).toEqual(puzzle("fresh"));
		expect(view.drills.map((d) => d.id)).toEqual(["p:today"]);
		expect(view.firstRun).toBe(true);
		expect(view.winningLine).toBe(70);
	});
});
