/**
 * Daily reminders (plan 002, "Reminders"; contracts/push.md). Stub: the
 * reminders owner fills it.
 */
import type { JobDeps } from "#/server/jobs/queues.server";

/** The `reminders` job, each minute. */
export async function runReminders(_deps: JobDeps): Promise<void> {
	throw new Error("002: not built yet");
}
