/**
 * Skeleton stub: the owner of this file replaces it. The exports are the
 * shape other modules compile against.
 */
import type { PgBoss } from "pg-boss";

import type { Send } from "./queues.server";

/** A `Send` that puts jobs on pg-boss. */
export function createSend(_boss: PgBoss): Send {
	throw new Error("not implemented");
}
