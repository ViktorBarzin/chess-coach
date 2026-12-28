/**
 * Tunables read at run time from `app_setting` (data-model.md), so changing
 * one needs no release (`analysis.budget-config`). The defaults are seeded by
 * drizzle/0001_seed_app_settings.sql; a missing or malformed row is a broken
 * deployment, so it throws rather than falling back. The engine budgets
 * (`engine.*`) are read by the Python worker, which raises the same way
 * (engine/chess_coach_engine/queue.py `budgets`).
 */
import { inArray } from "drizzle-orm";
import { z } from "zod";

import type { Thresholds } from "#/domain/types";
import { appSetting } from "#/server/db/schema.server";
import type { Db, Tx } from "#/server/db.server";

const seconds = z.number().positive();

const SETTINGS = {
	"weakness.rushed_s": z.object({ blitz: seconds, rapid: seconds }),
	"weakness.time_trouble_share": z.number().gt(0).lt(1),
	"weakness.winning_line": z.number().gt(50).lte(100),
	"explorer.min_interval_ms": z.number().int().positive(),
} as const;

type Key = keyof typeof SETTINGS;
type Values<K extends Key> = { [P in K]: z.infer<(typeof SETTINGS)[P]> };

async function read<K extends Key>(
	db: Db | Tx,
	keys: readonly K[],
): Promise<Values<K>> {
	const rows = await db
		.select()
		.from(appSetting)
		.where(inArray(appSetting.key, [...keys]));
	const byKey = new Map(rows.map((row) => [row.key, row.value]));
	const out: Partial<Record<Key, unknown>> = {};
	for (const key of keys) {
		if (!byKey.has(key)) throw new Error(`app_setting ${key} is missing`);
		const parsed = SETTINGS[key].safeParse(byKey.get(key));
		if (!parsed.success)
			throw new Error(
				`app_setting ${key} is invalid: ${z.prettifyError(parsed.error)}`,
			);
		out[key] = parsed.data;
	}
	return out as Values<K>;
}

/** The Weakness Area thresholds the domain module judges Mistakes with. */
export async function thresholds(db: Db | Tx): Promise<Thresholds> {
	const v = await read(db, [
		"weakness.rushed_s",
		"weakness.time_trouble_share",
		"weakness.winning_line",
	]);
	return {
		rushedS: v["weakness.rushed_s"],
		timeTroubleShare: v["weakness.time_trouble_share"],
		winningLine: v["weakness.winning_line"],
	};
}

/**
 * The least time between two lichess explorer requests
 * (`explorer.one-at-a-time`, `explorer.measured-limit`), seeded at 1,000 ms
 * by drizzle/0005_seed_explorer_setting.sql.
 */
export async function explorerMinIntervalMs(db: Db | Tx): Promise<number> {
	const v = await read(db, ["explorer.min_interval_ms"]);
	return v["explorer.min_interval_ms"];
}
