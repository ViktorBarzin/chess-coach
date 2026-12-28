import { describe, expect, test } from "bun:test";
import { weekStart } from "./week";

describe("weekStart", () => {
	test("focus.weekly-pick week: Monday of the local week and its UTC instant", () => {
		// Wednesday 2026-12-30 12:00 UTC.
		expect(
			weekStart(new Date("2026-12-30T12:00:00Z"), "Europe/London"),
		).toEqual({
			date: "2026-12-28",
			instant: new Date("2026-12-28T00:00:00Z"),
		});
		expect(weekStart(new Date("2026-12-30T12:00:00Z"), "Europe/Sofia")).toEqual(
			{
				date: "2026-12-28",
				instant: new Date("2026-12-27T22:00:00Z"),
			},
		);
	});

	test("focus.weekly-pick week: Monday 00:00 local starts the new week", () => {
		// Monday 2026-12-28 00:00 in Tokyo is Sunday 15:00 UTC.
		const monday = new Date("2026-12-27T15:00:00Z");
		expect(weekStart(monday, "Asia/Tokyo").date).toBe("2026-12-28");
		expect(weekStart(new Date(monday.getTime() - 1), "Asia/Tokyo").date).toBe(
			"2026-12-21",
		);
		// The same instant is still Sunday in London.
		expect(weekStart(monday, "Europe/London").date).toBe("2026-12-21");
	});

	test("focus.weekly-pick week: a week that spans a DST change", () => {
		// London moves to BST on Sunday 2026-03-29; that Sunday is in the week
		// of Monday 23 March (GMT), the next Monday starts at 23:00 UTC.
		expect(
			weekStart(new Date("2026-03-29T12:00:00Z"), "Europe/London"),
		).toEqual({
			date: "2026-03-23",
			instant: new Date("2026-03-23T00:00:00Z"),
		});
		expect(
			weekStart(new Date("2026-03-31T12:00:00Z"), "Europe/London"),
		).toEqual({
			date: "2026-03-30",
			instant: new Date("2026-03-29T23:00:00Z"),
		});
		// New York falls back on Sunday 2026-11-01.
		expect(
			weekStart(new Date("2026-11-03T12:00:00Z"), "America/New_York"),
		).toEqual({
			date: "2026-11-02",
			instant: new Date("2026-11-02T05:00:00Z"),
		});
		expect(
			weekStart(new Date("2026-11-01T12:00:00Z"), "America/New_York"),
		).toEqual({
			date: "2026-10-26",
			instant: new Date("2026-10-26T04:00:00Z"),
		});
	});

	test("focus.weekly-pick week: a zone ahead of UTC across the year end", () => {
		// Monday 2027-01-04 00:00 in Auckland (NZDT, +13) is 2027-01-03 11:00 UTC.
		expect(
			weekStart(new Date("2027-01-03T11:00:00Z"), "Pacific/Auckland"),
		).toEqual({
			date: "2027-01-04",
			instant: new Date("2027-01-03T11:00:00Z"),
		});
	});
});
