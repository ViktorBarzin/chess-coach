/**
 * Today's Session, derived and never stored (plan 002, "Session"). The
 * device and the server build it with the same function, from the Drills,
 * the Answers and the Focus.
 *
 * Which Drills are in it is decided from the Answers made before the day
 * started, so answering today never reshuffles the list. An answered Drill
 * always stays in, whatever the budget, so a rebuild after new Drills
 * arrive keeps every Answer given today.
 */
import { parseDrillId, puzzleDrillId } from "./drill-id";
import { pickPuzzles } from "./puzzle-themes";
import { answerOrder, replay } from "./scheduler";
import { addDays, dayStart, localDate } from "./time-zone";
import {
	type AnswerFact,
	type DrillId,
	type DrillInfo,
	type LocalDay,
	type PuzzleInfo,
	SECONDS_PER_DRILL_DEFAULT,
	SESSION_BUDGET_SECONDS,
	type SessionInput,
	type SessionItem,
	type SessionPlan,
	type SessionReason,
} from "./training-types";
import type { Candidate, Phase } from "./types";

/** `session.time-budget`: the recent time per Drill is over this many Drills. */
const RECENT_ANSWERS = 200;
/**
 * A gap between two Answers longer than this is a break between sittings,
 * not the time one Drill took.
 */
const SITTING_GAP_MS = 10 * 60_000;

/** The day holding `now` in `timeZone` (`session.daily`). */
export function localDay(now: Date, timeZone: string): LocalDay {
	const date = localDate(now.getTime(), timeZone);
	const next = addDays(date, 1);
	return {
		date,
		start: new Date(dayStart(date, timeZone)),
		end: new Date(dayStart(next, timeZone)),
	};
}

/**
 * The median time one whole Drill takes, in seconds, over the newest 200:
 * the gap between an Answer and the one before it in the same sitting, so
 * it covers the verdict, the best-line replay, Next and the next Drill's
 * moves (an Answer's own `ms` is only the time to the first move). The
 * default with no such gap. Pass the Answers made before today, so the
 * Session's size holds through the day.
 */
export function secondsPerDrill(answers: readonly AnswerFact[]): number {
	const times = [...answers].sort(answerOrder).map((a) => Date.parse(a.madeAt));
	const gaps = times
		.slice(1)
		.map((t, i) => t - (times[i] as number))
		.filter((gap) => gap > 0 && gap <= SITTING_GAP_MS)
		.slice(-RECENT_ANSWERS)
		.sort((a, b) => a - b);
	if (gaps.length === 0) return SECONDS_PER_DRILL_DEFAULT;
	const mid = Math.floor(gaps.length / 2);
	const median =
		gaps.length % 2 === 1
			? (gaps[mid] as number)
			: ((gaps[mid - 1] as number) + (gaps[mid] as number)) / 2;
	return median / 1000;
}

/** What the server sends for building a Session: a part of `TrainingView`. */
export interface TrainingFacts {
	drills: readonly DrillInfo[];
	answers: readonly AnswerFact[];
	focus: Candidate | null;
	newLimit: number;
	puzzles: readonly PuzzleInfo[];
	rating: number;
	/** True before the Player's first Game is Analysed (`firstrun.puzzle-session`). */
	firstRun: boolean;
}

/**
 * The Session input for `day`, the one way the device and the reminder job
 * turn the server's facts into a `SessionInput`, so both count the same
 * Session. `answers` defaults to the facts' Answers; the device passes its
 * own list with the Answers it has not sent yet. The time per Drill comes
 * from Answers made before the day started, so the Session's size holds
 * through the day.
 */
export function sessionInput(
	facts: TrainingFacts,
	day: LocalDay,
	opts: {
		seed: string;
		more: number;
		answers?: readonly AnswerFact[];
		previous?: readonly SessionItem[];
		current?: SessionInput["current"];
	},
): SessionInput {
	const answers = opts.answers ?? facts.answers;
	const start = day.start.getTime();
	return {
		day,
		drills: facts.drills,
		answers,
		focus: facts.focus,
		newLimit: facts.newLimit,
		secondsPerDrill: secondsPerDrill(
			answers.filter((a) => Date.parse(a.madeAt) < start),
		),
		budgetSeconds: SESSION_BUDGET_SECONDS,
		puzzles: facts.puzzles,
		rating: facts.rating,
		seed: opts.seed,
		more: opts.more,
		previous: opts.previous,
		current: opts.current,
		firstRun: facts.firstRun,
	};
}

const PHASES: ReadonlySet<Candidate> = new Set<Phase>([
	"opening",
	"middlegame",
	"endgame",
]);

/**
 * Whether a Drill counts toward the Focus `focus`: a game-phase Focus
 * matches the Drill's phase (`focus-rule.phase-filter`), any other Focus
 * its Weakness Area. An Opening Drill never does, whatever its stored
 * phase (`focus-rule.not-openings`).
 */
export function matchesFocus(drill: DrillInfo, focus: Candidate): boolean {
	if (drill.kind === "opening") return false;
	return PHASES.has(focus) ? drill.phase === focus : drill.area === focus;
}

interface Offer {
	drillId: DrillId;
	reason: SessionReason;
	cost: number;
}

/**
 * Fills the Session in order against the time budget. An item that does
 * not fit closes the budget; an extra round (`session.more`) opens a fresh
 * one for Focus extras. Answered items always join.
 */
class Filler {
	readonly items: Offer[] = [];
	readonly placed = new Set<DrillId>();
	private remaining: number;
	private open = true;
	private roundsLeft: number;

	constructor(
		private readonly budget: number,
		more: number,
		private readonly answered: (id: DrillId) => boolean,
	) {
		this.remaining = budget;
		this.roundsLeft = Math.max(0, more);
	}

	/** Whether an extra could still join. */
	get canTakeExtras(): boolean {
		return this.open || this.roundsLeft > 0;
	}

	offer(item: Offer, extra: boolean): void {
		if (this.placed.has(item.drillId)) return;
		if (this.open && item.cost <= this.remaining) {
			this.remaining -= item.cost;
		} else if (extra && this.roundsLeft > 0) {
			this.roundsLeft -= 1;
			this.open = true;
			this.remaining = this.budget - item.cost;
		} else if (this.answered(item.drillId)) {
			// Kept whatever the budget: an Answer given today stays in today's Session.
		} else {
			this.open = false;
			return;
		}
		this.items.push(item);
		this.placed.add(item.drillId);
	}
}

export function buildSession(input: SessionInput): SessionPlan {
	const start = input.day.start.getTime();
	const end = input.day.end.getTime();
	const drills = new Map(input.drills.map((d) => [d.id, d]));
	const puzzleIds = new Set(input.puzzles.map((p) => puzzleDrillId(p.id)));

	const before = new Map<DrillId, AnswerFact[]>();
	const today = new Map<DrillId, AnswerFact[]>();
	for (const a of input.answers) {
		const into = Date.parse(a.madeAt) < start ? before : today;
		const list = into.get(a.drillId);
		if (list) list.push(a);
		else into.set(a.drillId, [a]);
	}
	for (const list of today.values()) list.sort(answerOrder);
	const answered = (id: DrillId) => today.has(id);
	const cost = (id: DrillId) =>
		drills.get(id)?.costSeconds ?? input.secondsPerDrill;
	const fill = new Filler(input.budgetSeconds, input.more, answered);

	// Due Drills, most overdue first (`session.contents`).
	const due: { id: DrillId; at: number }[] = [];
	for (const d of input.drills) {
		const history = before.get(d.id);
		if (history === undefined) continue;
		const at = replay(history).due.getTime();
		if (at < end) due.push({ id: d.id, at });
	}
	due.sort((a, b) => a.at - b.at || compareIds(a.id, b.id));
	for (const d of due) {
		fill.offer({ drillId: d.id, reason: "due", cost: cost(d.id) }, false);
	}

	// New Drills: those first answered today take their slots first, so the
	// limit counts them. Within each of those two groups Mistake Drills (the
	// Focus first, then the newest Game) and Opening Drills (the most reached
	// position first, `opening-drill.new-limit`) take turns, a Mistake first.
	// The Focus orders only the Mistake Drills: an Opening Drill never counts
	// toward a Focus (`focus-rule.not-openings`), so ranking the groups by
	// Focus would put every Opening Drill behind all the Focus's Mistakes.
	const focus = input.focus;
	const isFocus = (d: DrillInfo) => focus !== null && matchesFocus(d, focus);
	const groups = [true, false].map((answeredToday) => {
		const mine = input.drills.filter(
			(d) =>
				d.kind !== "puzzle" &&
				!before.has(d.id) &&
				answered(d.id) === answeredToday,
		);
		return {
			mistakes: mine.filter((d) => d.kind === "mistake"),
			openings: mine.filter((d) => d.kind === "opening"),
		};
	});
	// The Focus first, then the newest Game; Drills with no Game after.
	const age = (d: DrillInfo) =>
		d.gameEndTime === null ? Infinity : -Date.parse(d.gameEndTime);
	const fresh: DrillInfo[] = [];
	for (const { mistakes, openings } of groups) {
		mistakes.sort(
			(x, y) =>
				Number(isFocus(y)) - Number(isFocus(x)) ||
				age(x) - age(y) ||
				compareIds(x.id, y.id),
		);
		openings.sort(
			(x, y) => (y.reached ?? 0) - (x.reached ?? 0) || compareIds(x.id, y.id),
		);
		for (let i = 0; i < Math.max(mistakes.length, openings.length); i++) {
			const m = mistakes[i];
			const o = openings[i];
			if (m) fresh.push(m);
			if (o) fresh.push(o);
		}
	}
	const newLimit = Math.max(0, input.newLimit);
	for (const d of fresh.slice(0, newLimit)) {
		fill.offer({ drillId: d.id, reason: "new", cost: cost(d.id) }, false);
	}

	// Focus extras: own new Mistake Drills of the Focus, then puzzles
	// (`session.focus-extras`). With no Focus, or before the first Game is
	// Analysed (`firstrun.puzzle-session`), any new Mistake Drill, then puzzles
	// mixed across themes (`session.no-focus-fill`).
	const extraFocus = input.firstRun ? null : focus;
	const reason: SessionReason = extraFocus === null ? "new" : "focus";
	for (const d of fresh.slice(newLimit)) {
		if (!fill.canTakeExtras) break;
		if (d.kind !== "mistake") continue;
		if (extraFocus !== null && !matchesFocus(d, extraFocus)) continue;
		fill.offer({ drillId: d.id, reason, cost: cost(d.id) }, true);
	}
	if (fill.canTakeExtras) {
		const seen = new Set<string>();
		for (const id of before.keys()) {
			const source = parseDrillId(id);
			if (source?.kind === "puzzle") seen.add(source.puzzleId);
		}
		const picks = pickPuzzles(
			input.puzzles,
			extraFocus,
			input.rating,
			seen,
			input.puzzles.length,
			input.seed,
		);
		for (const id of picks) {
			if (!fill.canTakeExtras) break;
			const drillId = puzzleDrillId(id);
			fill.offer({ drillId, reason, cost: cost(drillId) }, true);
		}
	}

	// Drills answered today that the steps above no longer reach, such as a
	// puzzle that left the pool: kept, in the order they were answered.
	const late = [...today.entries()]
		.filter(
			([id]) => !fill.placed.has(id) && (drills.has(id) || puzzleIds.has(id)),
		)
		.sort(([, a], [, b]) =>
			answerOrder(a[0] as AnswerFact, b[0] as AnswerFact),
		);
	for (const [id] of late) {
		const kind = drills.get(id)?.kind ?? "puzzle";
		const r: SessionReason = before.has(id)
			? "due"
			: kind === "puzzle"
				? reason
				: "new";
		fill.offer({ drillId: id, reason: r, cost: cost(id) }, false);
	}

	// A Drill whose first Answer today was not Solved comes back once
	// (`session.retry-missed`), in the order they were missed.
	const retries = fill.items
		.map((i) => ({ id: i.drillId, first: today.get(i.drillId)?.[0] }))
		.filter(
			(r): r is { id: DrillId; first: AnswerFact } =>
				r.first?.grade === "again",
		)
		.sort((a, b) => answerOrder(a.first, b.first));

	const items: SessionItem[] = fill.items.map((i) => ({
		drillId: i.drillId,
		reason: i.reason,
		answered: answered(i.drillId),
	}));
	for (const r of retries) {
		items.push({
			drillId: r.id,
			reason: "retry",
			answered: (today.get(r.id)?.length ?? 0) >= 2,
		});
	}

	const ordered = keepPlaces(items, input.previous, input.current);
	const estimatedSeconds = ordered.reduce((s, i) => s + cost(i.drillId), 0);
	return {
		day: input.day.date,
		items: ordered,
		estimatedSeconds,
		done: ordered.every((i) => i.answered),
	};
}

function itemKey(item: Pick<SessionItem, "drillId" | "reason">): string {
	return item.reason === "retry" ? `${item.drillId}#retry` : item.drillId;
}

/**
 * A rebuild keeps the items up to and including the current one where they
 * were, puts Drills that were not in the Session before right after it
 * (`firstrun.mistakes-join`), and new retry items at the end.
 */
function keepPlaces(
	fresh: SessionItem[],
	previous: readonly SessionItem[] | undefined,
	current: SessionInput["current"],
): SessionItem[] {
	if (previous === undefined || current == null) return fresh;
	const key = itemKey(current);
	const cut = previous.findIndex((i) => itemKey(i) === key);
	if (cut < 0) return fresh;

	const byKey = new Map(fresh.map((i) => [itemKey(i), i]));
	const before = new Set(previous.map(itemKey));
	const take = (items: readonly SessionItem[]) =>
		items.flatMap((i) => {
			const now = byKey.get(itemKey(i));
			return now === undefined ? [] : [now];
		});
	const joined = fresh.filter(
		(i) => !before.has(itemKey(i)) && i.reason !== "retry",
	);
	const retries = fresh.filter(
		(i) => !before.has(itemKey(i)) && i.reason === "retry",
	);
	return [
		...take(previous.slice(0, cut + 1)),
		...joined,
		...take(previous.slice(cut + 1)),
		...retries,
	];
}

function compareIds(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}
