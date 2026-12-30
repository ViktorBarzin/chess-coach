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
	/** The Import Check status line (005 `status.line`); online only, so not a replica key. */
	checks: ["checks"],
	/** The Game list and Game Reports (005), read from the replica. */
	games: ["games"],
} as const;

/**
 * The keys the device answers from its IndexedDB replica (spec 004), read
 * again after every append and pulled change. `queryKeys.me` is left out:
 * online it opens the app on the server (`openApp` writes the player row),
 * so only a setting reads it again: one appended here (`useSync().append`),
 * or one pulled from another device (the sync engine's `onChange`).
 */
export const REPLICA_KEYS = [
	queryKeys.weakness,
	queryKeys.mistakes,
	queryKeys.focus,
	queryKeys.progress,
	queryKeys.training,
	queryKeys.repertoire,
	queryKeys.games,
] as const;
