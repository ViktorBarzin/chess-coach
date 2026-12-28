/**
 * The app's own Prometheus metrics, on the process registry that
 * @viktorbarzin/metrics serves on METRICS_PORT. They measure the outcomes
 * `outcome.chesscom-polite`, `outcome.new-game-30min` (plan 001, Test
 * strategy) and `outcome.reminder-on-time` (plan 002).
 */
import { getRegistry } from "@viktorbarzin/metrics";
import { Counter, Histogram, type Registry } from "prom-client";

function registered<M>(registry: Registry, name: string, make: () => M): M {
	return (registry.getSingleMetric(name) as M | undefined) ?? make();
}

const registry = getRegistry();

/** One chess.com request, by HTTP status ("network" when none came back). */
export const chesscomRequests: Counter<"status"> = registered(
	registry,
	"chess_coach_chesscom_requests_total",
	() =>
		new Counter({
			name: "chess_coach_chesscom_requests_total",
			help: "Requests sent to the chess.com public API, by HTTP status.",
			labelNames: ["status"] as const,
			registers: [registry],
		}),
);

/**
 * Seconds from a new Game's end to the moment all its Mistakes are ready
 * for training. Only Games imported as new (engine priority 0) are
 * observed: a Backfill Game ended months ago and would hide the lag.
 */
export const analysisLag: Histogram = registered(
	registry,
	"chess_coach_analysis_lag_seconds",
	() =>
		new Histogram({
			name: "chess_coach_analysis_lag_seconds",
			help: "Seconds from a new Game's end to its Mistakes being ready.",
			buckets: [60, 120, 300, 600, 900, 1200, 1800, 2700, 3600, 7200, 21600],
			registers: [registry],
		}),
);

/**
 * Seconds from the minute a Player chose to the moment the reminders job
 * sent their reminder (`outcome.reminder-on-time`: 99% within 300 s). It
 * times the send; the push service's own delivery delay is not seen here.
 * Observed only when the push service accepted at least one of the
 * Player's pushes, so failed reminders never count as on time.
 */
export const reminderSendDelay: Histogram = registered(
	registry,
	"chess_coach_reminder_send_delay_seconds",
	() =>
		new Histogram({
			name: "chess_coach_reminder_send_delay_seconds",
			help: "Seconds from a Player's reminder time to the reminder being sent.",
			buckets: [5, 15, 30, 60, 90, 120, 180, 240, 300],
			registers: [registry],
		}),
);

/**
 * One reminder push, by what the push service answered: `sent` (2xx),
 * `gone` (404 or 410, the subscription is dropped), `refused` (any other
 * status, such as 403 from a bad VAPID key), `unreachable` (no answer) or
 * `no_keys` (a reminder was due but the pod has no VAPID keys).
 * Alert on `refused`, `unreachable` and `no_keys`: they mean phones get
 * nothing.
 */
export const reminderPushes: Counter<"outcome"> = registered(
	registry,
	"chess_coach_reminder_pushes_total",
	() =>
		new Counter({
			name: "chess_coach_reminder_pushes_total",
			help: "Reminder pushes sent to the push service, by outcome.",
			labelNames: ["outcome"] as const,
			registers: [registry],
		}),
);
