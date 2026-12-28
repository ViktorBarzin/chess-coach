import { addDays, dayStart, localDate } from "./time-zone";

/** One week's start in a Player's time zone. */
export interface WeekStart {
	/** The local Monday, YYYY-MM-DD. */
	date: string;
	/** The first instant of that Monday in the time zone. */
	instant: Date;
}

/**
 * The Monday of the week holding `at` in `timeZone`, and the instant that
 * Monday starts. Uses Intl only, so it holds across DST changes; when local
 * midnight does not exist (a DST gap at 00:00) the week starts at the first
 * instant of the Monday.
 */
export function weekStart(at: Date, timeZone: string): WeekStart {
	const today = localDate(at.getTime(), timeZone);
	const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
	const date = addDays(today, -weekday);
	return { date, instant: new Date(dayStart(date, timeZone)) };
}
