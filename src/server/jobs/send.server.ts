/**
 * Typed job sending. The jobs pod sends through its own PgBoss; the web pod
 * sends through the app pool (pg-boss `fromBunSql`), so it opens no
 * connection of its own and never supervises, schedules or migrates.
 */
import { getLogger } from "@viktorbarzin/log";
import { fromBunSql, PgBoss } from "pg-boss";

import {
	type JobPayloads,
	QUEUES,
	type QueueName,
	type Send,
} from "./queues.server";

/**
 * The default singleton key of a job, so a repeated send collapses into the
 * job already waiting: one check per username, one cleanup (it sweeps every
 * Player), one Focus run per Player (or the all-Players run), one puzzle
 * import, one reminders run, one Repertoire build per Player (or the
 * all-Players run) and one explorer request per position and band.
 */
export function singletonKey<Q extends QueueName>(
	queue: Q,
	data: JobPayloads[Q],
): string | undefined {
	switch (queue) {
		case "chesscom":
			return (data as JobPayloads["chesscom"]).username.toLowerCase();
		case "cleanup":
		case "puzzles-import":
		case "reminders":
			return "all";
		case "focus-weekly":
			return (data as JobPayloads["focus-weekly"]).playerId ?? "all";
		case "repertoire-build": {
			const { playerId } = data as JobPayloads["repertoire-build"];
			return playerId === undefined ? "all" : `repertoire:${playerId}`;
		}
		case "explorer": {
			const { positionKey, band } = data as JobPayloads["explorer"];
			return `explorer:${positionKey}|${band}`;
		}
		default:
			return undefined;
	}
}

/** A `Send` over a started PgBoss. */
export function bossSender(boss: PgBoss): Send {
	return async (queue, data, opts = {}) => {
		const key = opts.singletonKey ?? singletonKey(queue, data);
		await boss.send(queue, data, {
			retryLimit: QUEUES[queue].retryLimit,
			...(key === undefined ? {} : { singletonKey: key }),
			...(opts.startAfter ? { startAfter: opts.startAfter } : {}),
			...(opts.singletonSeconds
				? { singletonSeconds: opts.singletonSeconds }
				: {}),
		});
	};
}

const log = getLogger("chess-coach.send");
let webBoss: Promise<PgBoss> | null = null;

function startWebBoss(): Promise<PgBoss> {
	webBoss ??= (async () => {
		// Imported here so the jobs bundle never opens the web pool.
		const { pool } = await import("#/server/db.server");
		const boss = new PgBoss({
			db: fromBunSql(pool.getClient()),
			schema: "pgboss",
			supervise: false,
			schedule: false,
			migrate: false,
			registerInstance: false,
		});
		boss.on("error", (err) => log.exception("pg-boss sender error", err));
		await boss.start();
		return boss;
	})().catch((err: unknown) => {
		webBoss = null;
		throw err;
	});
	return webBoss;
}

/** The web pod's `Send`, on the app pool. */
export function getSend(): Send {
	return async (queue, data, opts) =>
		bossSender(await startWebBoss())(queue, data, opts);
}
