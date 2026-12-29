/**
 * TanStack Query keys, in one place. Biome has no TanStack Query lint, so a
 * typo'd key would silently never invalidate; build every key here. Each key
 * is a prefix: Mistakes of one area are `[...queryKeys.mistakes, area]`, and
 * invalidating `queryKeys.mistakes` refreshes them all.
 */
export const queryKeys = {
	me: ["me"],
	backfill: ["backfill"],
	weakness: ["weakness"],
	mistakes: ["mistakes"],
	focus: ["focus"],
	progress: ["progress"],
	training: ["training"],
	reminders: ["reminders"],
	repertoire: ["repertoire"],
	sync: ["sync"],
} as const;

/** The keys the device answers from its IndexedDB replica (spec 004). */
export const REPLICA_KEYS = [
	queryKeys.me,
	queryKeys.weakness,
	queryKeys.mistakes,
	queryKeys.focus,
	queryKeys.progress,
	queryKeys.training,
	queryKeys.repertoire,
] as const;
