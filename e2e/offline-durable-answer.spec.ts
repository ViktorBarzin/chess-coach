import { rmSync } from "node:fs";
import { expect, test } from "@playwright/test";

import { mistakeOf, playerTurn, playMove } from "./fixtures";
import {
	answerCurrent,
	deviceLog,
	itemKind,
	nextItem,
	offlinePlayer,
	persistentDevice,
	READY_MS,
	SEED_MS,
	signInOn,
	startSession,
	untilReady,
} from "./offline";

/**
 * Spec 004 US1.3: with no connection, an Answer shows as saved only once it
 * is on the device, and survives the browser being closed straight after.
 * The device is a persistent profile, so the second launch is the same
 * device with what it stored, and the browser gets no time to flush after
 * "saved" shows.
 */
test("004 US1.3 log.saved-after-disk: an Answer shown as saved offline is in the device log after the browser closes at once, and its Drill is not offered again", async ({
	browserName,
}, testInfo) => {
	// Persistent profiles are launched with Chromium (e2e/offline.ts).
	expect(browserName).toBe("chromium");
	test.setTimeout(SEED_MS + READY_MS + 120_000);
	const player = await offlinePlayer("durable", {
		games: 120,
		focus: "endgame",
		answers: 300,
	});
	const first = await persistentDevice(testInfo);
	try {
		const page = await signInOn(first.context, testInfo, player.email);
		await untilReady(page);
		await first.context.setOffline(true);
		await startSession(page);
		// A Mistake Drill, Solved with its best move, so the Session has no
		// retry of it (session.retry-missed) and must never offer it again.
		for (let i = 0; i < 30 && (await itemKind(page)) !== "mistake"; i++) {
			await answerCurrent(page);
			await nextItem(page);
		}
		const current = page.getByTestId("session-current");
		const drillId = (await current.getAttribute("data-drill-id")) ?? "";
		expect(drillId).toMatch(/^m:/);
		const { best } = await mistakeOf(drillId);

		const saved = current.getByTestId("answer-saved");
		await playerTurn(page);
		await playMove(page, best);
		await saved.waitFor({ state: "visible" });
		// Close the moment "saved" shows: no flush, no sync, no unload work.
		await first.context.close();

		const again = await persistentDevice(testInfo, first.dir);
		try {
			await again.context.setOffline(true);
			const reopened =
				again.context.pages()[0] ?? (await again.context.newPage());
			await reopened.goto("/session");
			await expect(reopened.getByTestId("session-progress")).toBeVisible({
				timeout: 15_000,
			});
			const log = await deviceLog(reopened, player.playerId);
			const answers = log.filter(
				(e) => e.kind === "answer" && e.payload.drillId === drillId && e.own,
			);
			expect(answers).toHaveLength(1);
			expect(answers[0]?.state).toBe("unsent");

			const item = reopened.locator(
				`[data-testid="session-item"][data-drill-id="${drillId}"]`,
			);
			await expect(item).toHaveAttribute("data-answered", "true");
			await expect(reopened.getByTestId("session-progress")).toHaveAttribute(
				"data-answered",
				/^[1-9]\d*$/,
			);
			await startSession(reopened);
			await expect(reopened.getByTestId("session-current")).not.toHaveAttribute(
				"data-drill-id",
				drillId,
			);
		} finally {
			await again.context.close();
		}
	} finally {
		rmSync(first.dir, { recursive: true, force: true });
	}
});
