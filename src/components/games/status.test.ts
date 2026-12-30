import { describe, expect, test } from "bun:test";

import type { CheckStatusView } from "#/lib/views";

import {
	awaitingCheck,
	checkButton,
	minutesLeft,
	stateText,
	statusActive,
	statusLine,
	timeControlText,
} from "./status";

const NOW = new Date("2026-12-30T12:00:00.000Z");
const at = (secondsAgo: number) =>
	new Date(NOW.getTime() - secondsAgo * 1000).toISOString();

function view(over: Partial<CheckStatusView> = {}): CheckStatusView {
	return {
		latest: null,
		cooldownUntil: null,
		backoffUntil: null,
		eta: {},
		...over,
	};
}

const finished = (over: Partial<NonNullable<CheckStatusView["latest"]>>) => ({
	startedBy: "app" as const,
	startedAt: at(125),
	state: "finished" as const,
	finishedAt: at(120),
	newGames: 0,
	pending: 0,
	...over,
});

describe("005 status line and button", () => {
	test("005 US1.1 check.button: once the server took the tap, the line says it is checking until a check started after the tap ends", () => {
		// The tap was 1 s ago; the last check finished 2 minutes before it.
		const tapped = view({
			latest: finished({}),
			cooldownUntil: at(-59),
		});
		expect(awaitingCheck(tapped, NOW)).toBe(true);
		expect(statusLine(tapped, NOW).state).toBe("checking");
		expect(statusActive(tapped, NOW)).toBe(true);
		// The check the tap started is running, then finished.
		const running = view({
			latest: finished({
				startedAt: at(0.5),
				state: "running",
				finishedAt: null,
			}),
			cooldownUntil: at(-59),
		});
		expect(statusLine(running, NOW)).toEqual({
			state: "checking",
			text: "Checking chess.com for new Games...",
		});
		const done = view({
			latest: finished({ startedAt: at(0.5), finishedAt: at(0) }),
			cooldownUntil: at(-59),
		});
		expect(awaitingCheck(done, NOW)).toBe(false);
		expect(statusLine(done, NOW)).toEqual({
			state: "finished",
			text: "Checked just now, no new Games.",
		});
	});

	test("005 US1.2 status.line: 'Checked just now, 2 new Games, 1 analysing', and the line keeps polling while any is pending", () => {
		const v = view({
			latest: finished({ finishedAt: at(10), newGames: 2, pending: 1 }),
		});
		expect(statusLine(v, NOW).text).toBe(
			"Checked just now, 2 new Games, 1 analysing.",
		);
		expect(statusActive(v, NOW)).toBe(true);
		const settled = view({
			latest: finished({ finishedAt: at(300), newGames: 1, pending: 0 }),
		});
		expect(statusLine(settled, NOW).text).toBe(
			"Checked 5 min ago, 1 new Game.",
		);
		expect(statusActive(settled, NOW)).toBe(false);
	});

	test("005 US1.3 check.cooldown: 30 s after a tap the button is disabled and says when it can be used again", () => {
		const v = view({
			latest: finished({ startedAt: at(29) }),
			cooldownUntil: at(-30),
		});
		expect(checkButton(v, NOW, true)).toEqual({
			disabled: true,
			label: "Check again in 30 s",
		});
		expect(checkButton(view({ cooldownUntil: at(1) }), NOW, true)).toEqual({
			disabled: false,
			label: "Check for new Games",
		});
	});

	test("005 US1.4 check.offline: with no connection the button is disabled", () => {
		expect(checkButton(view(), NOW, false).disabled).toBe(true);
		expect(checkButton(undefined, NOW, false).disabled).toBe(true);
		expect(checkButton(undefined, NOW, true).disabled).toBe(false);
	});

	test("005 US1.5 check.respects-backoff: while chess.com asks to wait, the line says when the next check runs", () => {
		const until = new Date("2026-12-30T12:05:00.000Z").toISOString();
		const time = new Date(until).toLocaleTimeString("en-GB", {
			hour: "2-digit",
			minute: "2-digit",
		});
		expect(statusLine(view({ backoffUntil: until }), NOW).text).toBe(
			`chess.com asked the app to wait; the next check runs at ${time}.`,
		);
		const failed = view({
			latest: finished({ state: "failed", finishedAt: at(30) }),
			backoffUntil: until,
		});
		expect(statusLine(failed, NOW)).toEqual({
			state: "failed",
			text: `The check just now failed. chess.com asked the app to wait; the next check runs at ${time}.`,
		});
		expect(
			statusLine(view({ latest: finished({ state: "failed" }) }), NOW).text,
		).toBe(
			"The check 2 min ago failed. The app tries again within 15 minutes.",
		);
	});

	test("005 US1.6 check.one-at-a-time: a running check the app started on its own shows as checking", () => {
		const v = view({
			latest: finished({
				startedBy: "app",
				state: "running",
				startedAt: at(3),
				finishedAt: null,
			}),
		});
		expect(statusLine(v, NOW).state).toBe("checking");
		expect(statusActive(v, NOW)).toBe(true);
	});

	test("005 US2.2 report.eta: Waiting and Analysing give about how many minutes are left, never under 1", () => {
		expect(stateText("waiting", 0, undefined)).toBe("Waiting");
		expect(stateText("analysing", 0, 3)).toBe("Analysing, about 3 min left");
		expect(stateText("waiting", 0, 7)).toBe("Waiting, about 7 min left");
		expect(stateText("analysed", 3, 2)).toBe("3 Mistakes");
		expect(stateText("analysed", 1, undefined)).toBe("1 Mistake");
		expect(stateText("analysed", 0, undefined)).toBe("No Mistakes");
		expect(stateText("failed", 0, undefined)).toBe("Analysis failed");
		expect(minutesLeft(0)).toBe("about 1 min left");
		expect(minutesLeft(-2)).toBe("about 1 min left");
		expect(minutesLeft(1.2)).toBe("about 2 min left");
	});

	test("005 US2.2 list.row: the time control reads in minutes", () => {
		expect(timeControlText("180+2")).toBe("3+2");
		expect(timeControlText("600")).toBe("10 min");
		expect(timeControlText("90+1")).toBe("1.5+1");
		expect(timeControlText("1/86400")).toBe("1/86400");
	});
});
