import { expect, test } from "bun:test";
import { logEntrySchema } from "#/lib/sync-types";
import { uuidv7 } from "./uuid";

test("004 log.device-ids: ids are UUIDv7, carry the time, pass the push schema and sort in the order made", () => {
	const ms = Date.parse("2026-12-29T10:00:00.000Z");
	const made = Array.from({ length: 5000 }, () => uuidv7(ms));
	expect(new Set(made).size).toBe(made.length);
	for (const id of made.slice(0, 50)) {
		expect(id).toMatch(
			/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
		);
		expect(
			Number.parseInt(id.replaceAll("-", "").slice(0, 12), 16),
		).toBeGreaterThanOrEqual(ms);
	}
	expect([...made].sort()).toEqual(made);
	const later = uuidv7(ms + 1000);
	expect(later > (made.at(-1) as string)).toBe(true);
	expect(
		logEntrySchema.safeParse({
			id: made[0],
			v: 1,
			kind: "answer",
			madeAt: new Date(ms).toISOString(),
			deviceId: "d",
			payload: {},
		}).success,
	).toBe(true);
});
