/**
 * The lichess opening explorer client (plan 003, "Explorer client"): the
 * `explorer` job fetches one answer with the app's token, one request at a
 * time across all Players, and caches it for 30 days.
 *
 * A stub until the explorer-engine owner builds it: a harmless no-op.
 */
import type { JobDeps, JobPayloads } from "#/server/jobs/queues.server";

export async function runExplorerJob(
	_deps: JobDeps,
	_data: JobPayloads["explorer"],
): Promise<void> {}
