/**
 * Today's Session on the device (plan 002, "Session"). The plan is derived
 * from the TrainingView, never stored: `buildSession` runs here on every
 * change, keeping the items already shown in place, so a refetch (new
 * Mistakes from the Backfill, an Answer from another tab) inserts new Drills
 * after the current one (`firstrun.mistakes-join`) and skips Drills answered
 * elsewhere, with no reload. Everything comes from the device's replica
 * (spec 004), so a whole Session runs with no connection
 * (`offline.full-training`): an Answer is a log entry written to the device
 * before it shows as saved (`log.saved-after-disk`), and the replica's
 * Answers, sent or not, are the ones the plan counts, so leaving and coming
 * back the same day resumes (`session.resume`).
 */
import { track } from "@viktorbarzin/telemetry/browser";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PlayableDrill } from "#/client/drill-player";
import { mistakeDrillViewsOf, trainingViewOf } from "#/client/replica/views";
import { useSync } from "#/client/sync/runtime";
import { useCurrentMe } from "#/components/app-shell";
import { useReplicaQuery } from "#/components/replica";
import { parseDrillId } from "#/domain/drill-id";
import { effectiveTrees } from "#/domain/repertoire-edits";
import type { Line } from "#/domain/repertoire-types";
import { buildSession, localDay, sessionInput } from "#/domain/session";
import type {
	AnswerFact,
	AnswerPayload,
	SessionItem,
	SessionPlan,
} from "#/domain/training-types";
import { queryKeys } from "#/lib/query-keys";
import type { MistakeDrillView, TrainingView } from "#/lib/views";
import { isOpening, itemFor, lineKey, openingLines } from "./opening-run";
import {
	boardMissing,
	type ItemKey,
	itemAt,
	keyId,
	nextOpen,
	type SaveState,
	saveStateOf,
} from "./session-state";

/** Boards fetched ahead of the current item. */
const PREFETCH = 10;

/** The day boundary follows the device's current time zone (`session.daily`). */
export function deviceTimeZone(): string {
	return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

export function useTraining() {
	return useReplicaQuery(queryKeys.training, trainingViewOf);
}

function plan(
	view: TrainingView,
	seed: string,
	answers: readonly AnswerFact[],
	more: number,
	previous: SessionPlan | null,
	current: ItemKey | null,
): SessionPlan {
	const day = localDay(new Date(), deviceTimeZone());
	return buildSession(
		sessionInput(view, day, {
			seed,
			more,
			answers,
			previous: previous?.day === day.date ? previous.items : undefined,
			current,
		}),
	);
}

/** Today's plan without any Session state, for the home page's count. */
export function useTodaysPlan(): SessionPlan | null {
	const me = useCurrentMe();
	const training = useTraining();
	const view = training.data;
	return useMemo(
		() => (view ? plan(view, me.playerId, view.answers, 0, null, null) : null),
		[view, me.playerId],
	);
}

const MORE_KEY = "chess-coach.session-more";

/** `session.more` asks of today, kept on the device so a return keeps them. */
function useMore(): [number, () => void] {
	const [more, setMore] = useState(0);
	useEffect(() => {
		const stored = readMore();
		if (stored > 0) setMore(stored);
	}, []);
	const askMore = useCallback(() => {
		setMore((m) => {
			const next = m + 1;
			window.localStorage.setItem(
				MORE_KEY,
				JSON.stringify({ day: todayDate(), more: next }),
			);
			return next;
		});
	}, []);
	return [more, askMore];
}

function todayDate(): string {
	return localDay(new Date(), deviceTimeZone()).date;
}

function readMore(): number {
	try {
		const raw = window.localStorage.getItem(MORE_KEY);
		if (!raw) return 0;
		const parsed = JSON.parse(raw) as { day?: string; more?: number };
		return parsed.day === todayDate() && typeof parsed.more === "number"
			? parsed.more
			: 0;
	} catch {
		// A value another version wrote; today starts with no extra asks.
		return 0;
	}
}

export interface CurrentDrill {
	key: ItemKey;
	item: SessionItem;
	/** Null while its board loads. */
	drill: PlayableDrill | null;
	/** The board fetch settled without this Drill's board. */
	boardFailed: boolean;
	/** An Opening Drill line on the board instead of one Drill (spec 003). */
	line: { line: Line; index: number; count: number; run: number } | null;
}

/** The Opening Drill lines being played, and which one is on the board. */
interface LineRun {
	lines: Line[];
	at: number;
	/** Tells one run's boards from the next one's. */
	id: number;
}

/** An item answered on a plan's day: `day/keyId`. */
function answeredId(day: string, key: ItemKey): string {
	return `${day}/${keyId(key)}`;
}

export function useTrainingSession() {
	const me = useCurrentMe();
	const training = useTraining();
	const view = training.data;
	const { append } = useSync();
	/** How many Answers this visit gave and saved on the device. */
	const [given, setGiven] = useState(0);
	/** The save of the latest Answer on the board shown now. */
	const [save, setSave] = useState<SaveState | null>(null);
	const [more, askMore] = useMore();
	const [playing, setPlaying] = useState(false);
	const [current, setCurrent] = useState<ItemKey | null>(null);
	const [sessionPlan, setPlan] = useState<SessionPlan | null>(null);
	/**
	 * Items skipped on this visit because their board would not load, by
	 * `keyId`. They are not offered again until the page is opened anew.
	 */
	const [skipped, setSkipped] = useState<ReadonlySet<string>>(() => new Set());
	/**
	 * Items answered in this tab, by `answeredId`: keyed by the plan's day
	 * too, so an item due again on a later day is open again even when the
	 * tab stayed open overnight.
	 */
	const answeredHere = useRef(new Set<string>());
	/**
	 * Items not to pick next on `day`: skipped on this visit, or answered in
	 * this tab while the plan has not counted that Answer yet (it is saved to
	 * the device first), so a quick Next never shows the same item again.
	 */
	const closed = useCallback(
		(skippedNow: ReadonlySet<string>, day: string): ReadonlySet<string> => {
			const ids = new Set(skippedNow);
			const prefix = `${day}/`;
			for (const id of answeredHere.current)
				if (id.startsWith(prefix)) ids.add(id.slice(prefix.length));
			return ids;
		},
		[],
	);
	/** The newest plan's day, read when an Answer is given. */
	const planDay = useRef<string | null>(null);
	const currentRef = useRef(current);
	currentRef.current = current;
	const [run, setRun] = useState<LineRun | null>(null);
	const runs = useRef(0);

	useEffect(() => {
		if (!view) return;
		setPlan((previous) =>
			plan(view, me.playerId, view.answers, more, previous, currentRef.current),
		);
	}, [view, more, me.playerId]);
	planDay.current = sessionPlan?.day ?? null;

	// A new board starts with no save shown.
	const currentId = current ? keyId(current) : null;
	useEffect(() => {
		if (currentId !== null) setSave(null);
	}, [currentId]);

	// Pick the first item to play. Later picks happen on Next, from the
	// newest plan, so a Drill another tab answered meanwhile is skipped then
	// and never taken off the board (`session.changes-between-drills`).
	useEffect(() => {
		if (!playing || !sessionPlan || run || current !== null) return;
		const first = nextOpen(
			sessionPlan.items,
			null,
			closed(skipped, sessionPlan.day),
		);
		if (first) setCurrent(first);
	}, [playing, sessionPlan, current, skipped, run, closed]);

	// At the first unanswered Opening Drill item, play the lines that cover
	// every unanswered Opening Drill item, from move 1 (US2.1).
	useEffect(() => {
		if (!playing || !sessionPlan || !view || run || current === null) return;
		if (!isOpening(current.drillId)) return;
		const item = itemAt(sessionPlan.items, current);
		if (!item || item.answered) return;
		const { lines, uncovered } = openingLines(
			sessionPlan.items,
			effectiveTrees(view.repertoire),
			skipped,
		);
		const nextSkipped =
			uncovered.length > 0
				? new Set([...skipped, ...uncovered.map(keyId)])
				: skipped;
		if (uncovered.length > 0) setSkipped(nextSkipped);
		const first = lines[0];
		if (!first) {
			setCurrent(
				nextOpen(
					sessionPlan.items,
					current,
					closed(nextSkipped, sessionPlan.day),
				),
			);
			return;
		}
		runs.current += 1;
		setRun({ lines, at: 0, id: runs.current });
		setCurrent(lineKey(sessionPlan.items, first, current));
	}, [playing, sessionPlan, view, run, current, skipped, closed]);

	// Boards of the Mistake Drills coming up, fetched a few ahead.
	const [boards, setBoards] = useState<Map<string, MistakeDrillView>>(
		() => new Map(),
	);
	const missing = useMemo(() => {
		if (!sessionPlan) return [];
		const items = sessionPlan.items;
		const at = current
			? items.findIndex(
					(i) => i.drillId === current.drillId && i.reason === current.reason,
				)
			: -1;
		const ahead = items
			.slice(Math.max(at, 0))
			.filter((i) => !i.answered || (current && i.drillId === current.drillId))
			.slice(0, PREFETCH + 1)
			.map((i) => i.drillId)
			.filter((id) => id.startsWith("m:") && !boards.has(id));
		return [...new Set(ahead)].sort();
	}, [sessionPlan, current, boards]);
	const prefetch = useReplicaQuery(
		[...queryKeys.training, "mistake-drills", missing],
		(s) => mistakeDrillViewsOf(s, missing),
		{ enabled: missing.length > 0 },
	);
	useEffect(() => {
		const got = prefetch.data;
		if (!got || got.length === 0) return;
		setBoards((old) => {
			const next = new Map(old);
			for (const m of got) next.set(m.id, m);
			return next;
		});
	}, [prefetch.data]);

	const finishedSent = useRef(new Set<string>());
	useEffect(() => {
		if (!sessionPlan?.done || given === 0) return;
		const key = `${sessionPlan.day}/${more}`;
		if (finishedSent.current.has(key)) return;
		finishedSent.current.add(key);
		track("session.finished", {
			day: sessionPlan.day,
			drills: sessionPlan.items.length,
			estimated_seconds: sessionPlan.estimatedSeconds,
			more,
		});
	}, [sessionPlan, given, more]);

	const onAnswer = useCallback(
		(key: ItemKey, answer: AnswerPayload) => {
			if (planDay.current !== null)
				answeredHere.current.add(answeredId(planDay.current, key));
			// The entry's own id is made by append; this one tells the saves apart.
			const attempt = crypto.randomUUID();
			setSave({ attempt, state: "saving" });
			append("answer", answer).then(
				() => {
					setGiven((n) => n + 1);
					setSave((s) => saveStateOf(s, attempt, "saved"));
				},
				(error: unknown) => {
					console.error("session: an Answer was not stored", error);
					setSave((s) => saveStateOf(s, attempt, "failed"));
				},
			);
			track("answer.given", {
				drill_kind: parseDrillId(answer.drillId)?.kind ?? "unknown",
				reason: key.reason,
				solved: answer.solved,
				grade: answer.grade,
				rule: answer.rule,
				ms: answer.ms,
				timed_out: answer.timedOut === true,
				wrong_try: answer.wrongTry === true,
				hints: answer.hints ?? 0,
				shown: answer.shown === true,
			});
		},
		[append],
	);

	/** One Player step of a line: an Answer to that move's own Opening Drill (US2.5). */
	const onLineAnswer = useCallback(
		(answer: AnswerPayload) => {
			onAnswer(itemFor(sessionPlan?.items ?? [], answer.drillId), answer);
		},
		[onAnswer, sessionPlan],
	);

	/** The next line, or the rest of the Session after the last one. */
	const onLineDone = useCallback(() => {
		if (!run || !sessionPlan) return;
		const at = run.at + 1;
		const line = run.lines[at];
		if (line) {
			setRun({ ...run, at });
			setCurrent((key) => (key ? lineKey(sessionPlan.items, line, key) : key));
			return;
		}
		setRun(null);
		setCurrent((key) =>
			nextOpen(sessionPlan.items, key, closed(skipped, sessionPlan.day)),
		);
	}, [run, sessionPlan, skipped, closed]);

	const onNext = useCallback(() => {
		setCurrent((key) =>
			sessionPlan
				? nextOpen(sessionPlan.items, key, closed(skipped, sessionPlan.day))
				: null,
		);
	}, [sessionPlan, skipped, closed]);

	/** Leaves an item whose board will not load, for the rest of this visit. */
	const onSkip = useCallback(
		(key: ItemKey) => {
			const next = new Set(skipped).add(keyId(key));
			setSkipped(next);
			setCurrent(
				sessionPlan
					? nextOpen(sessionPlan.items, key, closed(next, sessionPlan.day))
					: null,
			);
		},
		[sessionPlan, skipped, closed],
	);

	// A plan whose open items were all skipped is finished for this visit.
	const shownPlan = useMemo(
		() =>
			sessionPlan &&
			!sessionPlan.done &&
			skipped.size > 0 &&
			nextOpen(sessionPlan.items, null, skipped) === null
				? { ...sessionPlan, done: true }
				: sessionPlan,
		[sessionPlan, skipped],
	);

	const start = useCallback(() => setPlaying(true), []);
	const askForMore = useCallback(() => {
		setPlaying(true);
		setCurrent(null);
		askMore();
	}, [askMore]);

	// `session.changes-between-drills`: the page shows the plan it held
	// when the item on the board was picked, with this tab's own Answers,
	// and takes the newest plan when the Player moves on.
	const holdKey = current
		? `${keyId(current)}/${run ? `${run.id}/${run.at}` : ""}`
		: null;
	const heldPlan = useHeld(holdKey, shownPlan);
	const displayPlan = heldPlan && {
		...heldPlan,
		items: heldPlan.items.map((i) =>
			!i.answered && answeredHere.current.has(answeredId(heldPlan.day, i))
				? { ...i, answered: true }
				: i,
		),
	};
	const item = current && heldPlan ? itemAt(heldPlan.items, current) : null;
	const live =
		current && item && !run ? playable(current.drillId, view, boards) : null;
	// A Drill on the board keeps the board it started with, even when a
	// refetch drops or changes it.
	const drillHeld = useHeld(holdKey, live, (value) => value !== null);
	const runLine = run ? run.lines[run.at] : undefined;
	const currentDrill: CurrentDrill | null =
		current && run && runLine
			? {
					key: current,
					item: item ?? { ...current, answered: false },
					drill: null,
					boardFailed: false,
					line: {
						line: runLine,
						index: run.at,
						count: run.lines.length,
						run: run.id,
					},
				}
			: current && item
				? {
						key: current,
						item,
						drill: drillHeld,
						boardFailed: boardMissing(current.drillId, missing, {
							failed: prefetch.isError,
							fetching: prefetch.isFetching,
							got: prefetch.data,
						}),
						line: null,
					}
				: null;

	return {
		training,
		view,
		plan: displayPlan,
		playing,
		current: currentDrill,
		start,
		onAnswer,
		onLineAnswer,
		onLineDone,
		onNext,
		onSkip,
		retryBoards: prefetch.refetch,
		askForMore,
		/** The latest Answer on this board could not be stored on the device. */
		saveFailed: save?.state === "failed",
		/** The latest Answer on this board: shown as saved only once on disk. */
		saved: save?.state === "saved",
	};
}

function playable(
	id: string,
	view: TrainingView | undefined,
	boards: ReadonlyMap<string, MistakeDrillView>,
): PlayableDrill | null {
	const source = parseDrillId(id);
	if (!source || !view) return null;
	if (source.kind === "mistake") {
		const mistake = boards.get(id);
		return mistake ? { kind: "mistake", id, mistake } : null;
	}
	if (source.kind === "puzzle") {
		const puzzle = view.puzzles.find((p) => p.id === source.puzzleId);
		return puzzle ? { kind: "puzzle", id, puzzle } : null;
	}
	// Opening Drills are played as whole lines (CurrentDrill.line), never alone.
	return null;
}

/**
 * `value` as it was when `key` last changed, while `key` stays the same;
 * the live value while `key` is null. `ready` says whether a value may be
 * held yet: until it is, the live value shows.
 */
export function useHeld<T>(
	key: string | null,
	value: T,
	ready: (value: T) => boolean = (v) => v !== null && v !== undefined,
): T {
	const held = useRef<{ key: string | null; value: T; ready: boolean } | null>(
		null,
	);
	if (
		key === null ||
		held.current === null ||
		held.current.key !== key ||
		!held.current.ready
	)
		held.current = { key, value, ready: ready(value) };
	return held.current.value;
}
