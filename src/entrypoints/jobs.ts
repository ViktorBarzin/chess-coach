/**
 * Jobs entrypoint, bundled into .output/entrypoints/jobs.js and run by the
 * chess-coach-jobs Deployment:
 *
 *   bun .output/entrypoints/jobs.js
 *
 * The pg-boss worker (src/server/jobs/worker.server.ts) and its crons, the
 * LISTEN connection on engine_done, which wakes `derive`, and on
 * engine_claimed, which tells a claimed Game's Players it is being Analysed
 * (005 `list.live`), and /metrics on METRICS_PORT. JOB_POOL_MAX connections
 * in all (default 4): pg-boss 1, Drizzle 2, LISTEN 1 (Bun SQL keeps every
 * channel on one connection). Every ERROR line, failed Analyses included, is
 * reported to GlitchTip when SENTRY_DSN is set. SIGTERM stops taking jobs,
 * lets running ones finish for up to 60 s, then closes everything.
 *
 * At start it queues the first lichess puzzle import when the puzzle table
 * is empty (ensurePuzzles); after that the monthly cron keeps it fresh. It
 * also builds every Repertoire whose tree disagrees with whether the
 * explorer is on now (buildWhereExplorerChanged), so a lichess token
 * seeded or removed takes effect with the restart.
 *
 * Env (env.server.ts): DATABASE_URL, DATABASE_PASSWORD_FILE, JOB_POOL_MAX,
 * METRICS_PORT, SENTRY_DSN, CHESSCOM_BASE_URL, PUZZLES_URL,
 * VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (or VAPID_PRIVATE_KEY_FILE),
 * VAPID_SUBJECT, LICHESS_TOKEN (or LICHESS_TOKEN_FILE), EXPLORER_BASE_URL,
 * PUSH_RECORD_FILE (the e2e stack only).
 * Without all three VAPID values no reminder is sent. LICHESS_TOKEN is
 * optional: without it the explorer is off and Repertoires are built with no
 * new opponent replies.
 */
import * as Sentry from "@sentry/bun";
import {
	getLogger,
	installJsonConsole,
	onErrorRecord,
	setLogService,
} from "@viktorbarzin/log";
import { startMetricsServer } from "@viktorbarzin/metrics";
import { createSqlClient } from "@viktorbarzin/pg";
import {
	closeAndFlush,
	initServerTelemetry,
	reportLoggedError,
} from "@viktorbarzin/telemetry/server";
import { drizzle } from "drizzle-orm/bun-sql";
import { PgBoss } from "pg-boss";

import { app } from "#/app.config";
import { assertBunVersion } from "#/lib/bun-version";
import { runCleanup } from "#/server/account.server";
import * as schema from "#/server/db/schema.server";
import { runDerive } from "#/server/derive.server";
import {
	jobPoolMax,
	metricsPort,
	pgSettings,
	serverErrorDsn,
	serviceInfo,
} from "#/server/env.server";
import { runExplorerJob } from "#/server/explorer.server";
import { runFocusWeekly } from "#/server/focus.server";
import { runChesscomJob, scheduleChecks } from "#/server/import.server";
import { publishGameClaimed } from "#/server/import-check.server";
import type { JobDeps } from "#/server/jobs/queues.server";
import { bossSender } from "#/server/jobs/send.server";
import {
	bossOptions,
	drizzlePoolMax,
	startWorker,
} from "#/server/jobs/worker.server";
import { ensurePuzzles, runPuzzleImport } from "#/server/puzzles.server";
import { logRemindersAtStart, runReminders } from "#/server/reminders.server";
import {
	buildWhereExplorerChanged,
	runRepertoireBuild,
} from "#/server/repertoire.server";

assertBunVersion(Bun.version);
const service = { ...serviceInfo(), name: `${app.slug}-jobs` };
setLogService(service);
installJsonConsole();
const log = getLogger("chess-coach.jobs");

const dsn = serverErrorDsn();
if (dsn) {
	initServerTelemetry({
		release: service.version,
		service: service.name,
		environment: service.environment,
		dsn,
		sentry: Sentry,
	});
	onErrorRecord(reportLoggedError);
}

const metrics = startMetricsServer({ port: metricsPort() });
const client = createSqlClient(pgSettings(), {
	max: drizzlePoolMax(jobPoolMax()),
});
const boss = new PgBoss(bossOptions(pgSettings()));
boss.on("error", (err) => log.exception("pg-boss error", err));
await boss.start();

const deps: JobDeps = {
	db: drizzle({ client, schema }),
	send: bossSender(boss),
	now: () => new Date(),
};

await startWorker(boss, deps, {
	chesscom: (d, data) => runChesscomJob(d, data),
	derive: (d) => runDerive(d),
	"focus-weekly": (d, data) => runFocusWeekly(d, data),
	cleanup: (d, data) => runCleanup(d, data),
	"puzzles-import": (d, data) => runPuzzleImport(d, data),
	reminders: (d) => runReminders(d),
	"repertoire-build": (d, data) => runRepertoireBuild(d, data),
	explorer: (d, data) => runExplorerJob(d, data),
	"chesscom-schedule": (d) => scheduleChecks(d),
});
await ensurePuzzles(deps);
await buildWhereExplorerChanged(deps);
logRemindersAtStart();

// The engine's NOTIFY is not durable; the 30 s derive sweep covers a lost one.
const engineDone = await client.listen("engine_done", () => {
	deps.send("derive", { reason: "notify" }).catch((err: unknown) => {
		log.exception("queueing derive failed", err);
	});
});

// Lost like engine_done: the next pull or the status line's 15 s poll catches up.
const engineClaimed = await client.listen("engine_claimed", (jobId: string) => {
	publishGameClaimed(deps.db, jobId).catch((err: unknown) => {
		log.exception("announcing a claimed Game failed", err);
	});
});

let stopping = false;
async function stop(signal: string): Promise<void> {
	if (stopping) return;
	stopping = true;
	log.info("jobs stopping", { signal });
	await engineDone.unlisten();
	await engineClaimed.unlisten();
	await boss.stop({ graceful: true, timeout: 60_000 });
	metrics?.stop();
	await closeAndFlush(2000);
	await client.close();
	process.exit(0);
}
process.on("SIGTERM", () => void stop("SIGTERM"));
process.on("SIGINT", () => void stop("SIGINT"));
