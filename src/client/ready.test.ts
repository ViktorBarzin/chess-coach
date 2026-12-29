import { describe, expect, test } from "bun:test";

import { CANDIDATES } from "#/domain/types";
import { RESERVE_TARGET } from "#/lib/sync-types";
import {
	HOME_SCREEN_NEEDED,
	type ReadinessInput,
	type ReadyItem,
	readiness,
	STORAGE_REFUSED,
} from "./ready";

/** A device holding everything, on Android Chrome. */
function complete(over: Partial<ReadinessInput> = {}): ReadinessInput {
	return {
		workerActive: true,
		precacheComplete: true,
		synced: true,
		head: 1200,
		seenSeq: 1200,
		paging: false,
		heard: false,
		reserve: CANDIDATES.map((candidate) => ({
			candidate,
			held: RESERVE_TARGET,
			exhausted: false,
		})),
		persisted: true,
		ios: false,
		standalone: false,
		...over,
	};
}

function items(input: ReadinessInput): ReadyItem[] {
	return readiness(input).missing.map((m) => m.item);
}

describe("readiness", () => {
	test("004 US3.1 ready.indicator: a device holding everything is Ready Offline", () => {
		expect(readiness(complete())).toEqual({
			ready: true,
			missing: [],
			warnings: [],
		});
	});

	test("004 US3.2 ready.indicator: a fresh device lists every item with progress", () => {
		const result = readiness({
			workerActive: false,
			precacheComplete: false,
			synced: false,
			head: 0,
			seenSeq: 0,
			paging: false,
			heard: false,
			reserve: [],
			persisted: null,
			ios: true,
			standalone: false,
		});
		expect(result.ready).toBe(false);
		expect(result.missing.map((m) => m.item)).toEqual([
			"app",
			"data",
			"puzzles",
			"home_screen",
		]);
		expect(result.missing.find((m) => m.item === "data")?.progress).toBe(0);
		expect(result.missing.find((m) => m.item === "puzzles")?.progress).toBe(0);
	});

	test("mirror.engine: an active worker without the whole precache is not ready", () => {
		const missing = readiness(complete({ precacheComplete: false })).missing;
		expect(missing.map((m) => m.item)).toEqual(["app"]);
		expect(missing[0]?.detail).toContain("engine");
		expect(items(complete({ workerActive: false }))).toEqual(["app"]);
	});

	test("004 US3.3 ready.indicator: a change the device heard of but has not pulled shows until done", () => {
		const heard = readiness(complete({ heard: true }));
		expect(heard.ready).toBe(false);
		expect(heard.missing.map((m) => m.item)).toEqual(["data"]);
		const behind = readiness(complete({ head: 1300 }));
		expect(behind.missing.find((m) => m.item === "data")?.progress).toBeCloseTo(
			1200 / 1300,
		);
		// Done: the pull brought the device to the server's head.
		expect(items(complete({ head: 1300, seenSeq: 1300 }))).toEqual([]);
	});

	test("ready.indicator: a pull still paging reports how far it has got", () => {
		const paging = readiness(
			complete({ synced: false, head: 1000, seenSeq: 250, paging: true }),
		);
		expect(paging.missing.find((m) => m.item === "data")?.progress).toBe(0.25);
		// The cursor is a watermark far above any seq; only seq is compared.
		expect(items(complete({ paging: true, seenSeq: 1200 }))).toEqual(["data"]);
	});

	test("ready.indicator: a device that never pulled is not ready", () => {
		expect(items(complete({ synced: false, head: 0, seenSeq: 0 }))).toEqual([
			"data",
		]);
	});

	test("004 US3.4 mirror.puzzle-reserve: each candidate needs 200 puzzles or an exhausted pool", () => {
		const reserve = CANDIDATES.map((candidate, i) => ({
			candidate,
			held: i === 0 ? RESERVE_TARGET - 1 : RESERVE_TARGET,
			exhausted: false,
		}));
		const short = readiness(complete({ reserve }));
		expect(short.ready).toBe(false);
		const puzzles = short.missing.find((m) => m.item === "puzzles");
		expect(puzzles?.detail).toContain(`199 of ${RESERVE_TARGET}`);
		expect(puzzles?.progress).toBeCloseTo(
			(RESERVE_TARGET * CANDIDATES.length - 1) /
				(RESERVE_TARGET * CANDIDATES.length),
		);

		const exhausted = reserve.map((r) => ({ ...r, held: 12, exhausted: true }));
		expect(readiness(complete({ reserve: exhausted })).ready).toBe(true);

		const oneMissing = reserve.slice(1).map((r) => ({ ...r, held: 200 }));
		expect(items(complete({ reserve: oneMissing }))).toEqual(["puzzles"]);
	});

	test("mirror.lasting-storage: refused lasting storage warns but stays ready", () => {
		const refused = readiness(complete({ persisted: false }));
		expect(refused.ready).toBe(true);
		expect(refused.missing).toEqual([]);
		expect(refused.warnings).toEqual([
			{ item: "storage", detail: STORAGE_REFUSED, progress: null },
		]);
		const unknown = readiness(complete({ persisted: null }));
		expect(unknown.ready).toBe(true);
		expect(unknown.warnings).toEqual([]);
	});

	test("ready.ios-home-screen: an iPhone in a browser tab is never ready, and says why", () => {
		const tab = readiness(complete({ ios: true, standalone: false }));
		expect(tab.ready).toBe(false);
		expect(tab.missing).toEqual([
			{ item: "home_screen", detail: HOME_SCREEN_NEEDED, progress: null },
		]);
		expect(tab.missing[0]?.detail).toMatch(/Home Screen/);
		expect(readiness(complete({ ios: true, standalone: true })).ready).toBe(
			true,
		);
		// Elsewhere a browser tab is enough.
		expect(readiness(complete({ ios: false, standalone: false })).ready).toBe(
			true,
		);
	});
});
