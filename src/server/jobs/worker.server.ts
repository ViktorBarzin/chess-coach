/**
 * The jobs pod's pg-boss worker (plan 001, "Architecture"): creates every
 * queue, sets every schedule and works each queue with its handler.
 *
 * Connections, JOB_POOL_MAX in all (default 4): pg-boss 1, Drizzle
 * JOB_POOL_MAX - 2, and the dedicated LISTEN engine_done connection Bun SQL
 * opens beside the Drizzle pool.
 */
import { getLogger } from "@viktorbarzin/log";
import { type PgSettings, readPasswordFile } from "@viktorbarzin/pg";
import type { ConstructorOptions, PgBoss } from "pg-boss";

import { app } from "#/app.config";

import {
	type JobDeps,
	type JobPayloads,
	QUEUE_NAMES,
	QUEUES,
	type QueueName,
	type QueueSettings,
} from "./queues.server";

const log = getLogger("chess-coach.jobs");

/** The cron that queues chess.com checks; internal, so `Send` cannot reach it. */
export const CHECKS_QUEUE = "chesscom-schedule";

export interface Schedule {
	queue: QueueName | typeof CHECKS_QUEUE;
	cron: string;
	data: object;
	precision?: "second";
}

export const SCHEDULES: readonly Schedule[] = [
	/** Every active Player each 15 minutes, the rest daily (`import.active-cadence`). */
	{ queue: CHECKS_QUEUE, cron: "* * * * *", data: {} },
	/** The durable path behind LISTEN engine_done. */
	{
		queue: "derive",
		cron: "*/30 * * * * *",
		data: { reason: "sweep" },
		precision: "second",
	},
	/** Monday 00:00 in each Player's time zone (`focus.weekly-pick`). */
	{ queue: "focus-weekly", cron: "0 * * * *", data: {} },
	/** Games and archive months nobody links any more (`access.delete-account`). */
	{ queue: "cleanup", cron: "17 3 * * *", data: {} },
	/** The lichess puzzle database, monthly (`puzzle.source`). */
	{ queue: "puzzles-import", cron: "0 4 5 * *", data: {} },
	/** Reminders due this minute in each Player's time zone (`reminder.daily`). */
	{ queue: "reminders", cron: "* * * * *", data: {} },
	/** Every Player's Repertoire, Monday 05:00 UTC (`repertoire.built-after-backfill`). */
	{ queue: "repertoire-build", cron: "0 5 * * 1", data: { reason: "weekly" } },
];

export type Handlers = {
	[Q in QueueName]: (deps: JobDeps, data: JobPayloads[Q]) => Promise<unknown>;
} & { [CHECKS_QUEUE]: (deps: JobDeps) => Promise<unknown> };

/** pg-boss's own connection; the password file is read on every connect. */
export function bossOptions(settings: PgSettings): ConstructorOptions {
	const common = {
		max: 1,
		schema: "pgboss",
		application_name: `${app.slug}-jobs`,
	};
	const { passwordFile } = settings;
	if (!passwordFile) return { connectionString: settings.url, ...common };
	// pg lets a connectionString override every field, and a URL with no
	// password sets it to undefined, so with a file the parts are passed.
	const url = new URL(settings.url);
	return {
		host: url.hostname,
		port: url.port ? Number(url.port) : 5432,
		user: decodeURIComponent(url.username),
		database: decodeURIComponent(url.pathname.slice(1)),
		password: () => readPasswordFile(passwordFile),
		...common,
	};
}

/** The Drizzle pool: what JOB_POOL_MAX leaves after pg-boss and LISTEN. */
export function drizzlePoolMax(jobPoolMax: number): number {
	return Math.max(1, jobPoolMax - 2);
}

const CHECKS_SETTINGS: QueueSettings = {
	policy: "stately",
	localConcurrency: 1,
	expireInSeconds: 5 * 60,
	retryLimit: 0,
	retryBackoff: false,
};

function settings(name: string): QueueSettings {
	return name === CHECKS_QUEUE ? CHECKS_SETTINGS : QUEUES[name as QueueName];
}

/** Creates the queue, or brings an existing one to these settings (the policy is set only at creation). */
async function ensureQueue(boss: PgBoss, name: string): Promise<void> {
	const { policy, localConcurrency: _, ...settable } = settings(name);
	await boss.createQueue(name, { policy, ...settable });
	await boss.updateQueue(name, settable);
}

/** Creates every queue and schedule and starts a worker per queue. */
export async function startWorker(
	boss: PgBoss,
	deps: JobDeps,
	handlers: Handlers,
): Promise<void> {
	const names = [...QUEUE_NAMES, CHECKS_QUEUE];
	for (const name of names) await ensureQueue(boss, name);

	const wanted = new Set(SCHEDULES.map((s) => s.queue as string));
	for (const old of await boss.getSchedules())
		if (!wanted.has(old.name)) await boss.unschedule(old.name, old.key);
	for (const s of SCHEDULES)
		await boss.schedule(s.queue, s.cron, s.data, {
			tz: "UTC",
			...(s.precision ? { precision: s.precision } : {}),
		});

	for (const name of names) {
		const handler = handlers[name as QueueName] as (
			deps: JobDeps,
			data: unknown,
		) => Promise<unknown>;
		const { localConcurrency } = settings(name);
		await boss.work(name, { localConcurrency, batchSize: 1 }, async ([job]) => {
			if (!job) return;
			const started = Date.now();
			try {
				await handler(deps, job.data);
				log.debug("job done", {
					queue: name,
					job_id: job.id,
					ms: Date.now() - started,
				});
			} catch (err) {
				log.exception("job failed", err, { queue: name, job_id: job.id });
				throw err;
			}
		});
	}
	log.info("jobs worker started", {
		queues: names.length,
		schedules: SCHEDULES.length,
	});
}
