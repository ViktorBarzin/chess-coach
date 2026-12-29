import { rmSync } from "node:fs";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";

import {
	answerDrills,
	type DeviceEntry,
	deviceLog,
	type OfflinePlayer,
	offlinePlayer,
	openRepertoirePosition,
	pendingCount,
	persistentDevice,
	READY_MS,
	repertoireMove,
	replaceMove,
	SEED_MS,
	SYNC_MS,
	serverLog,
	signInOn,
	untilReady,
} from "./offline";

/**
 * Spec 004 US2.5 and US2.1, and quickstart steps 4 and 5: two devices of
 * one Player (two browser profiles), both offline. The phone answers three
 * Drills and replaces White's move after 1.e4 e5; the tablet answers two
 * and replaces the same move later. Back online with no click, every
 * entry reaches the server within a minute, and both devices end with all
 * five Answers and the later edit.
 */
test.describe.configure({ mode: "serial", timeout: 300_000 });

const PATH = ["e2e4", "e7e5"] as const;

let player: OfflinePlayer;
const devices: { context: BrowserContext; dir: string; page: Page }[] = [];
let phone: { answers: string[]; entries: DeviceEntry[] };
let tablet: { answers: string[]; entries: DeviceEntry[] };
let built = "";
let phoneMove = "";
let tabletMove = "";

async function ownUnsent(page: Page): Promise<DeviceEntry[]> {
	return (await deviceLog(page, player.playerId)).filter(
		(e) => e.own && e.state === "unsent",
	);
}

test.beforeAll(async ({ browserName }, testInfo) => {
	// Persistent profiles are launched with Chromium (e2e/offline.ts).
	expect(browserName).toBe("chromium");
	test.setTimeout(SEED_MS + 2 * READY_MS);
	player = await offlinePlayer("tworeconnect", {
		games: 120,
		focus: "middlegame",
		answers: 300,
	});
	for (let i = 0; i < 2; i++) {
		const { context, dir } = await persistentDevice(testInfo);
		const page = await signInOn(context, testInfo, player.email);
		devices.push({ context, dir, page });
	}
	for (const d of devices) await untilReady(d.page);
	built = player.seeded.whiteMoveAfterE4E5 ?? "";
	expect(built).toMatch(/^[a-h][1-8][a-h][1-8]$/);
	const others = ["b1c3", "d2d4", "f1c4", "d2d3"].filter((m) => m !== built);
	phoneMove = others[0] ?? "";
	tabletMove = others[1] ?? "";
	for (const d of devices) await d.context.setOffline(true);
});

test.afterAll(async () => {
	for (const d of devices) {
		await d.context.close();
		rmSync(d.dir, { recursive: true, force: true });
	}
});

test("004 US2.5 log.pending-count: Answers and an edit made offline show as waiting to be sent, by count", async () => {
	const [a, b] = devices;
	if (!a || !b) throw new Error("two devices");
	await expect.poll(() => pendingCount(a.page)).toBe(0);

	const answersA = await answerDrills(a.page, 3);
	await openRepertoirePosition(a.page, "white", PATH);
	expect(await repertoireMove(a.page)).toBe(built);
	await replaceMove(a.page, phoneMove);
	phone = { answers: answersA, entries: await ownUnsent(a.page) };
	expect(phone.entries.filter((e) => e.kind === "answer")).toHaveLength(3);
	expect(
		phone.entries.filter((e) => e.kind === "repertoire_edit"),
	).toHaveLength(1);
	await expect.poll(() => pendingCount(a.page)).toBe(phone.entries.length);

	// The tablet's edit is made later, so it wins (edits.later-wins).
	const answersB = await answerDrills(b.page, 2);
	await openRepertoirePosition(b.page, "white", PATH);
	await replaceMove(b.page, tabletMove);
	tablet = { answers: answersB, entries: await ownUnsent(b.page) };
	expect(tablet.entries.filter((e) => e.kind === "answer")).toHaveLength(2);
	await expect.poll(() => pendingCount(b.page)).toBe(tablet.entries.length);
	const phoneEdit = phone.entries.find((e) => e.kind === "repertoire_edit");
	const tabletEdit = tablet.entries.find((e) => e.kind === "repertoire_edit");
	expect(Date.parse(tabletEdit?.madeAt ?? "")).toBeGreaterThan(
		Date.parse(phoneEdit?.madeAt ?? ""),
	);
});

test("004 US2.1 log.auto-send: back online, every entry from both devices reaches the server within a minute with no action, and both devices end with all five Answers and the later edit (outcome.sync-1min)", async () => {
	test.setTimeout(SYNC_MS * 4 + 120_000);
	const before = await serverLog(player.playerId);
	const all = [...phone.entries, ...tablet.entries].map((e) => e.id);
	expect(all.some((id) => before.ids.includes(id))).toBe(false);

	const back = Date.now();
	for (const d of devices) await d.context.setOffline(false);
	await expect
		.poll(
			async () => {
				const ids = (await serverLog(player.playerId)).ids;
				return all.filter((id) => !ids.includes(id)).length;
			},
			{ timeout: SYNC_MS, intervals: [1_000] },
		)
		.toBe(0);
	const reachedMs = Date.now() - back;
	console.log(`outcome.sync-1min: ${reachedMs} ms`);
	const after = await serverLog(player.playerId);
	expect(after.count - before.count).toBe(all.length);
	// Each entry once (log.merge-by-id).
	expect(new Set(after.ids).size).toBe(after.ids.length);

	const answers = [...phone.entries, ...tablet.entries]
		.filter((e) => e.kind === "answer")
		.map((e) => e.id);
	expect(answers).toHaveLength(5);
	for (const d of devices) {
		// log.all-devices: each device pulls the other's entries.
		await expect
			.poll(
				async () => {
					const held = new Map(
						(await deviceLog(d.page, player.playerId)).map((e) => [e.id, e]),
					);
					return all.filter((id) => held.get(id)?.state !== "sent").length;
				},
				{ timeout: SYNC_MS * 2, intervals: [2_000] },
			)
			.toBe(0);
		await expect.poll(() => pendingCount(d.page)).toBe(0);
		// edits.later-wins: the tablet's move on both devices.
		await expect
			.poll(
				async () => {
					await openRepertoirePosition(d.page, "white", PATH);
					return repertoireMove(d.page);
				},
				{ timeout: SYNC_MS * 2, intervals: [3_000] },
			)
			.toBe(tabletMove);
	}
});
