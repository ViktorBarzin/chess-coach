/**
 * Wall-clock reads in an IANA time zone, with Intl only. The week, the
 * Session's day and the reminder window all use these, so they agree on
 * where a local day starts, across DST changes.
 */

const DAY_MS = 86_400_000;

/** A local date and time, as the clock on the wall reads it. */
export interface Wall {
	year: number;
	month: number;
	day: number;
	hour: number;
	minute: number;
	second: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The wall clock at instant `ms` in `timeZone`. */
export function wallClock(ms: number, timeZone: string): Wall {
	let f = formatters.get(timeZone);
	if (f === undefined) {
		f = new Intl.DateTimeFormat("en-US", {
			timeZone,
			hourCycle: "h23",
			year: "numeric",
			month: "numeric",
			day: "numeric",
			hour: "numeric",
			minute: "numeric",
			second: "numeric",
		});
		formatters.set(timeZone, f);
	}
	const parts = f.formatToParts(new Date(ms));
	const get = (type: Intl.DateTimeFormatPartTypes): number =>
		Number(parts.find((p) => p.type === type)?.value);
	return {
		year: get("year"),
		month: get("month"),
		day: get("day"),
		hour: get("hour"),
		minute: get("minute"),
		second: get("second"),
	};
}

/** `YYYY-MM-DD` of a wall clock reading. */
export function wallDate(w: Wall): string {
	return new Date(Date.UTC(w.year, w.month - 1, w.day))
		.toISOString()
		.slice(0, 10);
}

/** `YYYY-MM-DD` of instant `ms` in `timeZone`. */
export function localDate(ms: number, timeZone: string): string {
	return wallDate(wallClock(ms, timeZone));
}

/** The date `days` days after `date` (`YYYY-MM-DD`); negative goes back. */
export function addDays(date: string, days: number): string {
	return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS)
		.toISOString()
		.slice(0, 10);
}

/**
 * The first instant of local date `date` in `timeZone`. Tries the offsets
 * in force half a day either side and keeps the earliest that falls on
 * `date`, so it holds across DST changes and a midnight that does not exist.
 */
export function dayStart(date: string, timeZone: string): number {
	const wall = Date.parse(`${date}T00:00:00Z`);
	const starts = [wall - DAY_MS / 2, wall + DAY_MS / 2]
		.map((probe) => wall - offsetMs(probe, timeZone))
		.filter((instant) => localDate(instant, timeZone) === date);
	if (starts.length === 0) {
		throw new Error(`no start found for ${date} in ${timeZone}`);
	}
	return Math.min(...starts);
}

/** The time zone's offset from UTC at instant `ms`, in milliseconds. */
function offsetMs(ms: number, timeZone: string): number {
	const w = wallClock(ms, timeZone);
	const asUtc = Date.UTC(
		w.year,
		w.month - 1,
		w.day,
		w.hour,
		w.minute,
		w.second,
	);
	return asUtc - (ms - (ms % 1000));
}
