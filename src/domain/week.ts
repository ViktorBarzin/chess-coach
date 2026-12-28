/** One week's start in a Player's time zone. */
export interface WeekStart {
	/** The local Monday, YYYY-MM-DD. */
	date: string;
	/** The first instant of that Monday in the time zone. */
	instant: Date;
}

const DAY_MS = 86_400_000;

/**
 * The Monday of the week holding `at` in `timeZone`, and the instant that
 * Monday starts. Uses Intl only, so it holds across DST changes; when local
 * midnight does not exist (a DST gap at 00:00) the week starts at the first
 * instant of the Monday.
 */
export function weekStart(at: Date, timeZone: string): WeekStart {
	const local = wallClock(at.getTime(), timeZone);
	const day = Date.UTC(local.year, local.month - 1, local.day);
	const mondayWall = day - ((new Date(day).getUTCDay() + 6) % 7) * DAY_MS;
	const date = new Date(mondayWall).toISOString().slice(0, 10);

	// mondayWall is Monday 00:00 read as if UTC. Try the offsets in force
	// half a day either side and keep the earliest instant that is on Monday.
	const candidates = [mondayWall - DAY_MS / 2, mondayWall + DAY_MS / 2]
		.map((probe) => mondayWall - offsetMs(probe, timeZone))
		.filter((instant) => {
			const w = wallClock(instant, timeZone);
			return toDate(w) === date;
		});
	const instant = Math.min(...candidates);
	return { date, instant: new Date(instant) };
}

interface Wall {
	year: number;
	month: number;
	day: number;
	hour: number;
	minute: number;
	second: number;
}

function wallClock(ms: number, timeZone: string): Wall {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone,
		hourCycle: "h23",
		year: "numeric",
		month: "numeric",
		day: "numeric",
		hour: "numeric",
		minute: "numeric",
		second: "numeric",
	}).formatToParts(new Date(ms));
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

function toDate(w: Wall): string {
	return new Date(Date.UTC(w.year, w.month - 1, w.day))
		.toISOString()
		.slice(0, 10);
}
