/**
 * Realtime (ADR-0001, Realtime contract): one LISTEN connection per pod on
 * this app's channel, an SSE stream per tab, and pg_notify to publish.
 *
 * Every `invalidate` also names `queryKeys.sync`, so any server write tells
 * the Player's devices to pull (spec 004, `mirror.automatic`) without each
 * writer having to remember it.
 */
import { createSqlClient } from "@viktorbarzin/pg";
import {
	createRealtime,
	poolNotify,
	type Realtime,
	type RealtimeEvent,
} from "@viktorbarzin/realtime/server";

import { app } from "#/app.config";
import { queryKeys } from "#/lib/query-keys";
import { pool } from "./db.server";
import { pgSettings } from "./env.server";

const base = createRealtime(() => ({
	channel: app.realtimeChannel,
	createListenClient: () =>
		createSqlClient(pgSettings(), { max: 1, idleTimeout: 0 }),
	notify: poolNotify(() => pool.getClient()),
}));

const SYNC = JSON.stringify(queryKeys.sync);

/** `event` with `queryKeys.sync` among its keys when it is an `invalidate`. */
export function withSync(event: RealtimeEvent): RealtimeEvent {
	if (event.type !== "invalidate") return event;
	if (event.keys.some((k) => JSON.stringify(k) === SYNC)) return event;
	return { ...event, keys: [...event.keys, queryKeys.sync] };
}

export const realtime: Realtime<RealtimeEvent> = {
	start: () => base.start(),
	stop: () => base.stop(),
	subscribe: (request, topic) => base.subscribe(request, topic),
	publish: (to, event) => base.publish(to, withSync(event)),
	publishInTx: (tx, to, event) => base.publishInTx(tx, to, withSync(event)),
	size: () => base.size(),
};
