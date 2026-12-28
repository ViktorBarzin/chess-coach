/**
 * The app's own Prometheus metrics, on the process registry that
 * @viktorbarzin/metrics serves on METRICS_PORT. They measure the outcomes
 * `outcome.chesscom-polite` and `outcome.new-game-30min` (plan 001, Test
 * strategy).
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
