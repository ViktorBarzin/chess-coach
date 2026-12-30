/**
 * The words of the Import Check button and status line, and of a Game's
 * state (005 `status.line`, `check.*`, `list.row`, `report.eta`). Pure, so
 * the rules are tested without a page; the clock is passed in.
 */
import type { GameState } from "#/client/replica/views";
import type { CheckStatusView } from "#/lib/views";

/** The cooldown after a tap (`check.cooldown`); the server keeps the same 60 s. */
export const COOLDOWN_MS = 60_000;
/** The status line asks the server again this often while anything is pending. */
export const STATUS_POLL_MS = 15_000;

const ms = (iso: string) => Date.parse(iso);

/** "about 3 min left"; never under 1 minute (`report.eta`). */
export function minutesLeft(minutes: number): string {
	return `about ${Math.max(1, Math.ceil(minutes))} min left`;
}

/** "14:05", in the device's time zone. */
export function clockTime(at: string): string {
	return new Date(at).toLocaleTimeString("en-GB", {
		hour: "2-digit",
		minute: "2-digit",
	});
}

/** "just now", "5 min ago", "2 h ago", else the day: "28 Dec". */
export function ago(at: string, now: Date): string {
	const seconds = Math.max(0, (now.getTime() - ms(at)) / 1000);
	if (seconds < 60) return "just now";
	if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
	if (seconds < 24 * 3600) return `${Math.floor(seconds / 3600)} h ago`;
	return `on ${gameDate(at)}`;
}

/** A Game's date for its row: "28 Dec". */
export function gameDate(at: string): string {
	return new Date(at).toLocaleDateString("en-GB", {
		day: "numeric",
		month: "short",
	});
}

const plural = (n: number, one: string, many = `${one}s`) =>
	`${n} ${n === 1 ? one : many}`;

/**
 * A tap the server took that no Import Check has answered yet: the latest
 * check started before the tap (`cooldownUntil` minus the cooldown, on the
 * server's clock). pg-boss takes up to about 2 s to start the job, so the
 * line says "Checking" from the tap's answer on (`outcome.check-feedback-1s`).
 */
export function awaitingCheck(view: CheckStatusView, now: Date): boolean {
	if (view.cooldownUntil === null) return false;
	const until = ms(view.cooldownUntil);
	if (until <= now.getTime()) return false;
	const tappedAt = until - COOLDOWN_MS;
	return view.latest === null || ms(view.latest.startedAt) < tappedAt;
}

/** A check is running, or one was asked for, or its Games are pending: poll. */
export function statusActive(view: CheckStatusView, now: Date): boolean {
	return (
		awaitingCheck(view, now) ||
		view.latest?.state === "running" ||
		(view.latest?.pending ?? 0) > 0
	);
}

export type StatusState = "none" | "checking" | "finished" | "failed";

/** The status line under the button (`status.line`, `check.respects-backoff`). */
export function statusLine(
	view: CheckStatusView,
	now: Date,
): { state: StatusState; text: string } {
	const backoff =
		view.backoffUntil !== null && ms(view.backoffUntil) > now.getTime()
			? `chess.com asked the app to wait; the next check runs at ${clockTime(view.backoffUntil)}.`
			: null;
	const latest = view.latest;
	if (awaitingCheck(view, now) || latest?.state === "running")
		return { state: "checking", text: "Checking chess.com for new Games..." };
	if (latest === null)
		return { state: "none", text: backoff ?? "No check for new Games yet." };
	if (latest.state === "failed")
		return {
			state: "failed",
			text: `The check ${ago(latest.finishedAt ?? latest.startedAt, now)} failed. ${
				backoff ?? "The app tries again within 15 minutes."
			}`,
		};
	const found =
		latest.newGames === 0
			? "no new Games"
			: `${plural(latest.newGames, "new Game")}${
					latest.pending > 0 ? `, ${latest.pending} analysing` : ""
				}`;
	const line = `Checked ${ago(latest.finishedAt ?? latest.startedAt, now)}, ${found}.`;
	return { state: "finished", text: backoff ? `${line} ${backoff}` : line };
}

/** The button: whether a tap may go to the server, and what it says (`check.cooldown`, `check.offline`). */
export function checkButton(
	view: CheckStatusView | undefined,
	now: Date,
	online: boolean,
): { disabled: boolean; label: string } {
	const label = "Check for new Games";
	if (!online) return { disabled: true, label };
	if (view?.cooldownUntil) {
		const left = Math.ceil((ms(view.cooldownUntil) - now.getTime()) / 1000);
		if (left > 0) return { disabled: true, label: `Check again in ${left} s` };
	}
	return { disabled: false, label };
}

/** A Game's state as its row and report say it (`list.row`, `report.pending`). */
export function stateText(
	state: GameState,
	mistakes: number,
	eta: number | undefined,
): string {
	const left = eta === undefined ? "" : `, ${minutesLeft(eta)}`;
	switch (state) {
		case "waiting":
			return `Waiting${left}`;
		case "analysing":
			return `Analysing${left}`;
		case "failed":
			return "Analysis failed";
		case "analysed":
			return mistakes === 0 ? "No Mistakes" : plural(mistakes, "Mistake");
	}
}

/** chess.com's time control in minutes: "180+2" is "3+2", "600" is "10 min". */
export function timeControlText(tc: string): string {
	const match = /^(\d+)(?:\+(\d+))?$/.exec(tc);
	if (!match) return tc;
	const base = Number(match[1]) / 60;
	const minutes = Number.isInteger(base) ? String(base) : base.toFixed(1);
	return match[2] === undefined ? `${minutes} min` : `${minutes}+${match[2]}`;
}

export const RESULT_TEXT = { win: "Won", draw: "Drew", loss: "Lost" } as const;
