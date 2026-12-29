import { describe, expect, test } from "bun:test";
import { focusRuleFor } from "./focus-rule";
import { puzzleRating } from "./puzzle-rating";
import {
	buildSession,
	localDay,
	matchesFocus,
	secondsPerDrill,
	sessionInput,
} from "./session";
import {
	type AnswerFact,
	type DrillInfo,
	type Grade,
	PUZZLE_RATING_BAND,
	PUZZLE_RATING_DEFAULT,
	type PuzzleInfo,
	SECONDS_PER_DRILL_DEFAULT,
	type SessionInput,
	type SessionPlan,
} from "./training-types";
import { CANDIDATES, type Candidate, type Phase } from "./types";

const DAY_MS = 86_400_000;
const TZ = "Europe/London";
/** Monday 2026-12-28, 18:00 in London. */
const NOW = new Date("2026-12-28T18:00:00Z");
const DAY = localDay(NOW, TZ);
const at = (offsetMs: number) =>
	new Date(DAY.start.getTime() + offsetMs).toISOString();

let answerSeq = 0;
function answer(
	drillId: string,
	madeAt: string,
	grade: Grade,
	ms = 30_000,
): AnswerFact {
	answerSeq += 1;
	return {
		id: `a${String(answerSeq).padStart(6, "0")}`,
		drillId,
		madeAt,
		grade,
		ms,
	};
}

function mistake(
	id: string,
	opts: {
		area?: Candidate;
		phase?: Phase;
		endDay?: number;
		cost?: number;
	} = {},
): DrillInfo {
	const end = new Date(
		DAY.start.getTime() - (opts.endDay ?? 30) * DAY_MS,
	).toISOString();
	return {
		id: `m:${id}:20`,
		kind: "mistake",
		area: opts.area ?? "middlegame",
		phase: opts.phase ?? "middlegame",
		addedAt: end,
		gameEndTime: end,
		...(opts.cost === undefined ? {} : { costSeconds: opts.cost }),
	};
}

function puzzle(id: string, rating: number, themes: string[]): PuzzleInfo {
	return {
		id,
		fen: "8/8/8/8/8/8/8/8 w - - 0 1",
		moves: ["a1a2", "a2a3"],
		rating,
		themes,
	};
}

/** A Drill reviewed `daysAgo` days before today, due again some days later. */
function reviewed(drillId: string, daysAgo: number): AnswerFact[] {
	return [answer(drillId, at(-daysAgo * DAY_MS - 3_600_000), "good")];
}

function input(over: Partial<SessionInput>): SessionInput {
	return {
		day: DAY,
		drills: [],
		answers: [],
		focus: null,
		newLimit: 10,
		secondsPerDrill: 40,
		budgetSeconds: 900,
		puzzles: [],
		rating: 1500,
		seed: "player-1",
		more: 0,
		firstRun: false,
		...over,
	};
}

const ids = (plan: SessionPlan) => plan.items.map((i) => i.drillId);
const byReason = (plan: SessionPlan, reason: string) =>
	plan.items.filter((i) => i.reason === reason).map((i) => i.drillId);

describe("localDay", () => {
	test("session.daily: the day starts at local midnight", () => {
		expect(localDay(new Date("2026-12-28T23:30:00Z"), "Europe/Sofia")).toEqual({
			date: "2026-12-29",
			start: new Date("2026-12-28T22:00:00Z"),
			end: new Date("2026-12-29T22:00:00Z"),
		});
		expect(
			localDay(new Date("2026-12-28T03:00:00Z"), "America/New_York").date,
		).toBe("2026-12-27");
	});

	test("session.daily: a DST day is 23 hours long", () => {
		const d = localDay(new Date("2026-03-29T12:00:00Z"), "Europe/London");
		expect(d.start.toISOString()).toBe("2026-03-29T00:00:00.000Z");
		expect(d.end.toISOString()).toBe("2026-03-29T23:00:00.000Z");
	});
});

describe("secondsPerDrill", () => {
	test("session.time-budget: 40 s with no Answers, else the median whole-Drill time of the newest 200", () => {
		expect(secondsPerDrill([])).toBe(SECONDS_PER_DRILL_DEFAULT);
		expect(secondsPerDrill([answer("m:x:1", at(-DAY_MS), "good")])).toBe(
			SECONDS_PER_DRILL_DEFAULT,
		);
		/** One sitting of Answers `gapsMs` apart, from `startMs`. */
		const sitting = (startMs: number, gapsMs: number[]) => {
			let t = startMs;
			return [
				answer("m:x:1", at(t), "good"),
				...gapsMs.map((gap) => {
					t += gap;
					return answer("m:x:1", at(t), "good");
				}),
			];
		};
		const old = sitting(-90 * DAY_MS, Array(50).fill(500_000));
		const recent = sitting(-DAY_MS, [
			...Array(100).fill(10_000),
			...Array(100).fill(20_000),
		]);
		expect(secondsPerDrill([...recent, ...old])).toBe(15);
		expect(secondsPerDrill(recent.slice(0, 4))).toBe(10);
	});

	test("session.time-budget: a Drill's time is the whole Drill, not the time to the first move, and breaks between sittings do not count", () => {
		// Moves after 9 s, but verdict, line replay and Next make each Drill 28 s.
		const answers = [0, 28_000, 56_000, 84_000, 3_600_000, 3_628_000].map((t) =>
			answer("m:x:1", at(-DAY_MS + t), "good", 9_000),
		);
		expect(secondsPerDrill(answers)).toBe(28);
	});

	test("session.time-budget: the time per Drill comes from Answers before today, so answering does not resize the Session", () => {
		const before = [
			answer("m:a:20", at(-DAY_MS), "good"),
			answer("m:b:20", at(-DAY_MS + 20_000), "good"),
		];
		const today = [
			answer("m:a:20", at(60_000), "good", 90_000),
			answer("m:b:20", at(120_000), "good", 90_000),
		];
		const facts = {
			drills: [],
			answers: [...before, ...today],
			focus: null,
			newLimit: 10,
			puzzles: [],
			rating: 1500,
			firstRun: false,
		};
		const input = sessionInput(facts, DAY, { seed: "p", more: 0 });
		expect(input.secondsPerDrill).toBe(20);
		expect(input.answers).toHaveLength(4);
	});
});

describe("matchesFocus", () => {
	test("focus-rule.phase-filter: a phase Focus matches the phase, another Focus the area", () => {
		const d = mistake("g1", { area: "rushed", phase: "endgame" });
		expect(matchesFocus(d, "endgame")).toBe(true);
		expect(matchesFocus(d, "rushed")).toBe(true);
		expect(matchesFocus(d, "middlegame")).toBe(false);
		expect(matchesFocus(d, "time_trouble")).toBe(false);
	});
});

describe("buildSession", () => {
	test("002 US1.1 session.contents: due Drills most overdue first, then new Drills, sized to the budget", () => {
		const due = [mistake("d1"), mistake("d2"), mistake("d3")];
		const fresh = Array.from({ length: 30 }, (_, i) =>
			mistake(`n${i}`, { endDay: i + 1 }),
		);
		const answers = [
			...reviewed("m:d1:20", 3), // due tomorrow-ish or today
			...reviewed("m:d2:20", 40),
			...reviewed("m:d3:20", 20),
		];
		const plan = buildSession(input({ drills: [...fresh, ...due], answers }));
		// A single good Answer is due again within days: all three are due.
		expect(byReason(plan, "due")).toEqual(["m:d2:20", "m:d3:20", "m:d1:20"]);
		// Ten new, newest Game first.
		expect(byReason(plan, "new").slice(0, 10)).toEqual(
			Array.from({ length: 10 }, (_, i) => `m:n${i}:20`),
		);
		// 900 s at 40 s: 22 Drills; the rest is filled with new Mistakes (no Focus).
		expect(plan.items).toHaveLength(22);
		expect(plan.estimatedSeconds).toBe(880);
		expect(plan.done).toBe(false);
	});

	test("002 US1.1 session.time-budget: due Drills that do not fit stay out, most overdue in", () => {
		const drills = Array.from({ length: 40 }, (_, i) => mistake(`d${i}`));
		const answers = drills.flatMap((d, i) => reviewed(d.id, 10 + i));
		const plan = buildSession(input({ drills, answers, secondsPerDrill: 60 }));
		expect(plan.items).toHaveLength(15);
		expect(ids(plan)).toEqual(
			Array.from({ length: 15 }, (_, i) => `m:d${39 - i}:20`),
		);
	});

	test("002 US1.1 session.contents: new Drills of the Focus come first, then the newest Game", () => {
		const drills = [
			mistake("a", { area: "middlegame", endDay: 1 }),
			mistake("b", { area: "time_trouble", endDay: 9 }),
			mistake("c", { area: "middlegame", endDay: 2 }),
			mistake("d", { area: "time_trouble", endDay: 3 }),
		];
		const plan = buildSession(
			input({ drills, focus: "time_trouble", newLimit: 3 }),
		);
		expect(byReason(plan, "new")).toEqual(["m:d:20", "m:b:20", "m:a:20"]);
		// Beyond the limit only the Focus's own Mistakes are extras; c is not one.
		expect(byReason(plan, "focus")).toEqual([]);
	});

	test("002 US1.1 session.includes-openings: due Opening Drills join and count by their own cost", () => {
		const opening: DrillInfo = {
			id: "o:white:rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b:e7e5",
			kind: "opening",
			area: null,
			phase: null,
			addedAt: at(-50 * DAY_MS),
			gameEndTime: null,
			costSeconds: 12,
		};
		const plan = buildSession(
			input({
				drills: [opening, mistake("d1")],
				answers: [...reviewed(opening.id, 30), ...reviewed("m:d1:20", 5)],
			}),
		);
		expect(ids(plan)).toEqual([opening.id, "m:d1:20"]);
		expect(plan.estimatedSeconds).toBe(52);
	});

	test("003 opening-drill.new-limit: new Opening Drills count toward the new limit, the most reached first, taking turns with Mistake Drills", () => {
		const opening = (n: string, reached: number): DrillInfo => ({
			id: `o:white:k${n} w KQkq -:e2e4`,
			kind: "opening",
			area: null,
			phase: null,
			addedAt: at(-DAY_MS),
			gameEndTime: null,
			reached,
		});
		const openings = [
			opening("a", 3),
			opening("b", 40),
			opening("c", 12),
			opening("d", 12),
		];
		const mistakes = [
			mistake("old", { endDay: 9 }),
			mistake("new", { endDay: 1 }),
		];
		const plan = buildSession(
			input({ drills: [...openings, ...mistakes], newLimit: 5 }),
		);
		expect(byReason(plan, "new").slice(0, 5)).toEqual([
			"m:new:20",
			"o:white:kb w KQkq -:e2e4",
			"m:old:20",
			"o:white:kc w KQkq -:e2e4",
			"o:white:kd w KQkq -:e2e4",
		]);
		// Past the limit no Opening Drill joins as an extra.
		expect(ids(plan)).not.toContain("o:white:ka w KQkq -:e2e4");
		// The Focus orders the Mistake Drills, an Opening Drill answered today
		// keeps its slot, and Opening Drills still take turns with the Mistakes.
		const focused = buildSession(
			input({
				drills: [
					...openings,
					...mistakes,
					mistake("tt", { area: "time_trouble", endDay: 20 }),
				],
				focus: "time_trouble",
				newLimit: 3,
				answers: [answer("o:white:ka w KQkq -:e2e4", at(3_600_000), "good")],
			}),
		);
		expect(byReason(focused, "new")).toEqual([
			"o:white:ka w KQkq -:e2e4",
			"m:tt:20",
			"o:white:kb w KQkq -:e2e4",
		]);
		// A game-phase Focus "opening" does not pull Opening Drills ahead.
		const phased = buildSession(
			input({
				drills: [
					...openings.map((o) => ({ ...o, phase: "opening" as const })),
					mistake("op", { endDay: 20 }),
				],
				focus: "opening",
				newLimit: 2,
			}),
		);
		expect(byReason(phased, "new")).toEqual([
			"m:op:20",
			"o:white:kb w KQkq -:e2e4",
		]);
	});

	test("003 opening-drill.new-limit: a Focus with more new Mistake Drills than the limit still takes turns with Opening Drills", () => {
		// Shaped like the live Player on 2026-12-29: Focus Missed Wins with
		// hundreds of new Focus Mistake Drills, one Mistake answered the day
		// before, and new Opening Drills that never count toward a Focus.
		const focusMistakes = Array.from({ length: 30 }, (_, i) =>
			mistake(`mw${i}`, { area: "missed_wins", endDay: 1 + i }),
		);
		const others = Array.from({ length: 30 }, (_, i) =>
			mistake(`mg${i}`, { area: "middlegame", endDay: 1 + i }),
		);
		const openings = [5, 40, 12].map(
			(reached, i): DrillInfo => ({
				id: `o:black:k${i} b - -:e7e5`,
				kind: "opening",
				area: null,
				phase: null,
				addedAt: at(2 * 3_600_000),
				gameEndTime: null,
				costSeconds: 10,
				reached,
			}),
		);
		const plan = buildSession(
			input({
				drills: [...focusMistakes, ...others, ...openings],
				focus: "missed_wins",
				answers: [answer("m:mw29:20", at(-3_600_000), "again")],
			}),
		);
		expect(byReason(plan, "new")).toEqual([
			"m:mw0:20",
			"o:black:k1 b - -:e7e5",
			"m:mw1:20",
			"o:black:k2 b - -:e7e5",
			"m:mw2:20",
			"o:black:k0 b - -:e7e5",
			"m:mw3:20",
			"m:mw4:20",
			"m:mw5:20",
			"m:mw6:20",
		]);
	});

	test("002 US1.6 session.retry-missed: a Drill missed today comes back once at the end", () => {
		const drills = [mistake("d1"), mistake("d2"), mistake("d3")];
		const history = drills.flatMap((d, i) => reviewed(d.id, 10 + i));
		const missed = answer("m:d2:20", at(10 * 3_600_000), "again");
		const solved = answer("m:d1:20", at(10 * 3_600_000 + 60_000), "good");
		const plan = buildSession(
			input({ drills, answers: [...history, missed, solved] }),
		);
		expect(
			plan.items.map((i) => `${i.drillId}/${i.reason}/${i.answered}`),
		).toEqual([
			"m:d3:20/due/false",
			"m:d2:20/due/true",
			"m:d1:20/due/true",
			"m:d2:20/retry/false",
		]);
		// Missed again on the retry: no third try.
		const again = answer("m:d2:20", at(11 * 3_600_000), "again");
		const after = buildSession(
			input({ drills, answers: [...history, missed, solved, again] }),
		);
		expect(byReason(after, "retry")).toEqual(["m:d2:20"]);
		expect(after.items.at(-1)).toEqual({
			drillId: "m:d2:20",
			reason: "retry",
			answered: true,
		});
		// Solved first time: no retry.
		expect(
			byReason(
				buildSession(input({ drills, answers: [...history, solved] })),
				"retry",
			),
		).toEqual([]);
	});

	test("002 US1.7 session.resume: coming back the same day gives the same Session with every Answer kept", () => {
		const drills = [
			...Array.from({ length: 8 }, (_, i) => mistake(`d${i}`)),
			...Array.from({ length: 30 }, (_, i) =>
				mistake(`n${i}`, {
					endDay: i + 1,
					area: i % 2 ? "endgame" : "rushed",
					phase: i % 2 ? "endgame" : "middlegame",
				}),
			),
		];
		const history = drills.slice(0, 8).flatMap((d, i) => reviewed(d.id, 5 + i));
		const puzzles = Array.from({ length: 40 }, (_, i) =>
			puzzle(`P${i}`, 1500, ["endgame"]),
		);
		const base = input({ drills, answers: history, focus: "endgame", puzzles });
		const morning = buildSession(base);
		// Answer the first 12, a few missed, then leave and come back.
		const given = morning.items
			.slice(0, 12)
			.map((item, i) =>
				answer(
					item.drillId,
					at(9 * 3_600_000 + i * 60_000),
					i % 4 === 0 ? "again" : "good",
				),
			);
		const evening = buildSession({ ...base, answers: [...history, ...given] });
		const kept = evening.items.filter((i) => i.reason !== "retry");
		expect(kept.map((i) => i.drillId)).toEqual(ids(morning));
		expect(kept.slice(0, 12).every((i) => i.answered)).toBe(true);
		expect(kept.slice(12).some((i) => i.answered)).toBe(false);
		expect(byReason(evening, "retry")).toEqual(
			given.filter((a) => a.grade === "again").map((a) => a.drillId),
		);
	});

	test("002 US1.7 session.resume: answering every Drill does not change which Drills are in", () => {
		const drills = Array.from({ length: 40 }, (_, i) =>
			mistake(`n${i}`, { endDay: i + 1 }),
		);
		const puzzles = Array.from({ length: 40 }, (_, i) =>
			puzzle(`P${i}`, 1500, ["advantage"]),
		);
		const base = input({ drills, puzzles, focus: "missed_wins" });
		const first = buildSession(base);
		const all = first.items.map((item, i) =>
			answer(item.drillId, at(8 * 3_600_000 + i), "good"),
		);
		const later = buildSession({ ...base, answers: all });
		expect(ids(later)).toEqual(ids(first));
		expect(later.done).toBe(true);
	});

	test("002 US1.8 session.more: after the Session is done, asking for more adds Focus extras", () => {
		const drills = [
			...Array.from({ length: 12 }, (_, i) =>
				mistake(`n${i}`, { endDay: i + 1, area: "rushed" }),
			),
			...Array.from({ length: 40 }, (_, i) =>
				mistake(`r${i}`, {
					endDay: 20 + i,
					area: i < 30 ? "rushed" : "middlegame",
				}),
			),
		];
		const puzzles = Array.from({ length: 50 }, (_, i) =>
			puzzle(`P${i}`, 1500, i < 25 ? ["quietMove"] : ["fork"]),
		);
		const base = input({
			drills,
			puzzles,
			focus: "rushed",
			budgetSeconds: 400,
			secondsPerDrill: 40,
		});
		const first = buildSession(base);
		expect(first.items).toHaveLength(10);
		const all = first.items.map((item, i) =>
			answer(item.drillId, at(8 * 3_600_000 + i), "good"),
		);
		const done = buildSession({ ...base, answers: all });
		expect(done.done).toBe(true);

		const more = buildSession({ ...base, answers: all, more: 1 });
		expect(ids(more).slice(0, 10)).toEqual(ids(first));
		const extras = more.items.slice(10);
		expect(extras).toHaveLength(10);
		expect(extras.every((i) => i.reason === "focus" && !i.answered)).toBe(true);
		// Own Mistakes of the Focus first: two beyond the limit of 10, then r0...
		expect(extras.map((i) => i.drillId)).toEqual([
			"m:n10:20",
			"m:n11:20",
			...Array.from({ length: 8 }, (_, i) => `m:r${i}:20`),
		]);
		// A second ask goes on through the rushed Mistakes and then rushed puzzles only.
		const twice = buildSession({ ...base, answers: all, more: 30 });
		const tail = twice.items.slice(10).map((i) => i.drillId);
		expect(tail.filter((id) => id.startsWith("m:r"))).toHaveLength(30);
		expect(tail.filter((id) => id.startsWith("p:"))).toHaveLength(25);
		expect(tail).not.toContain("m:r35:20");
	});

	test("002 US2.5 focus-rule.phase-filter: endgame Focus extras are endgame Mistakes, then endgame puzzles", () => {
		const drills = [
			...Array.from({ length: 10 }, (_, i) =>
				mistake(`n${i}`, {
					endDay: i + 1,
					phase: "middlegame",
					area: "middlegame",
				}),
			),
			mistake("e1", { endDay: 40, phase: "endgame", area: "rushed" }),
			mistake("e2", { endDay: 41, phase: "endgame", area: "endgame" }),
			mistake("x1", { endDay: 42, phase: "opening", area: "opening" }),
		];
		const puzzles = [
			...Array.from({ length: 10 }, (_, i) =>
				puzzle(`E${i}`, 1500, ["endgame", "short"]),
			),
			...Array.from({ length: 10 }, (_, i) =>
				puzzle(`M${i}`, 1500, ["middlegame", "advantage"]),
			),
			puzzle("Efar", 1800, ["endgame"]),
		];
		const plan = buildSession(
			input({ drills, puzzles, focus: "endgame", newLimit: 0 }),
		);
		const focus = byReason(plan, "focus");
		expect(focus.slice(0, 2)).toEqual(["m:e1:20", "m:e2:20"]);
		expect(focus.slice(2).every((id) => /^p:E\d$/.test(id))).toBe(true);
		expect(focus).toHaveLength(12);
		expect(plan.items.every((i) => i.reason === "focus")).toBe(true);
	});

	test("session.focus-extras: own new Mistake Drills of the Focus beyond the limit come before Focus puzzles", () => {
		const drills = [
			mistake("w1", { area: "missed_wins", endDay: 1 }),
			mistake("w2", { area: "missed_wins", endDay: 2 }),
			mistake("w3", { area: "missed_wins", endDay: 3 }),
			mistake("o1", { area: "middlegame", endDay: 4 }),
		];
		const puzzles = [
			...Array.from({ length: 30 }, (_, i) =>
				puzzle(`W${i}`, 1500, ["crushing"]),
			),
			...Array.from({ length: 30 }, (_, i) =>
				puzzle(`Q${i}`, 1500, ["quietMove"]),
			),
		];
		const plan = buildSession(
			input({ drills, puzzles, focus: "missed_wins", newLimit: 1 }),
		);
		expect(byReason(plan, "new")).toEqual(["m:w1:20"]);
		const extras = byReason(plan, "focus");
		expect(extras.slice(0, 2)).toEqual(["m:w2:20", "m:w3:20"]);
		expect(extras.slice(2).length).toBeGreaterThan(0);
		expect(extras.slice(2).every((id) => /^p:W\d+$/.test(id))).toBe(true);
		expect(ids(plan)).not.toContain("m:o1:20");
	});

	test("session.no-focus-fill schedule.new-limit: with no Focus, time left goes to new Mistake Drills past the limit, then puzzles mixed across themes", () => {
		const drills = Array.from({ length: 4 }, (_, i) =>
			mistake(`n${i}`, { endDay: i + 1 }),
		);
		const themes = ["endgame", "crushing", "quietMove", "short", "opening"];
		const puzzles = themes.flatMap((theme) =>
			Array.from({ length: 10 }, (_, i) =>
				puzzle(`${theme}${i}`, 1500, [theme]),
			),
		);
		const plan = buildSession(input({ drills, puzzles, newLimit: 2 }));
		expect(ids(plan).slice(0, 4)).toEqual(drills.map((d) => d.id));
		const picked = ids(plan).slice(4);
		expect(picked.length).toBe(18);
		expect(picked.every((id) => id.startsWith("p:"))).toBe(true);
		const seen = new Set(
			picked.map((id) => themes.find((th) => id.startsWith(`p:${th}`))),
		);
		expect(seen.size).toBeGreaterThan(2);
		// With a Focus the limit holds: no third new Drill outside the Focus.
		const focused = buildSession(
			input({ drills, puzzles, newLimit: 2, focus: "time_trouble" }),
		);
		expect(byReason(focused, "new")).toHaveLength(2);
	});

	test("002 US2.6 focus-rule.not-openings: no Focus rule applies to an Opening Drill", () => {
		for (const focus of [...CANDIDATES, null]) {
			expect(focusRuleFor("opening", focus)).toBe("none");
		}
		expect(focusRuleFor("mistake", "rushed")).toBe("rushed_wait");
	});

	test("002 US4.3 puzzle.player-rating: no blitz or rapid Games gives puzzles near 1500", () => {
		const rating = puzzleRating([]);
		expect(rating).toBe(PUZZLE_RATING_DEFAULT);
		const puzzles = [
			...Array.from({ length: 30 }, (_, i) =>
				puzzle(
					`N${i}`,
					1400 + i * 7,
					i % 2 ? ["endgame", "short"] : ["middlegame", "advantage"],
				),
			),
			...Array.from({ length: 30 }, (_, i) =>
				puzzle(`F${i}`, 1700 + i * 10, ["endgame"]),
			),
			...Array.from({ length: 30 }, (_, i) =>
				puzzle(`L${i}`, 900 + i, ["middlegame"]),
			),
		];
		const plan = buildSession(input({ puzzles, rating }));
		expect(plan.items.length).toBeGreaterThan(10);
		const byId = new Map(puzzles.map((p) => [`p:${p.id}`, p]));
		for (const item of plan.items) {
			const p = byId.get(item.drillId);
			expect(p).toBeDefined();
			expect(Math.abs((p?.rating ?? 0) - 1500)).toBeLessThanOrEqual(
				PUZZLE_RATING_BAND,
			);
		}
	});

	test("firstrun.puzzle-session: before any Mistake Drill the Session is puzzles mixed across themes", () => {
		const puzzles = [
			...Array.from({ length: 20 }, (_, i) =>
				puzzle(`W${i}`, 1500, ["advantage"]),
			),
			...Array.from({ length: 20 }, (_, i) => puzzle(`T${i}`, 1500, ["short"])),
			...Array.from({ length: 20 }, (_, i) =>
				puzzle(`R${i}`, 1500, ["quietMove"]),
			),
		];
		const plan = buildSession(input({ puzzles, firstRun: true }));
		expect(plan.items).toHaveLength(22);
		const kinds = new Set(plan.items.slice(0, 3).map((i) => i.drillId[2]));
		expect(kinds).toEqual(new Set(["W", "T", "R"]));
	});

	test("firstrun.puzzle-session: once a Game is Analysed, puzzles follow the Focus even when the Game left no Mistake Drill", () => {
		const puzzles = [
			...Array.from({ length: 30 }, (_, i) =>
				puzzle(`E${i}`, 1500, ["endgame"]),
			),
			...Array.from({ length: 30 }, (_, i) =>
				puzzle(`M${i}`, 1500, ["middlegame"]),
			),
		];
		const plan = buildSession(
			input({ puzzles, focus: "endgame", firstRun: false }),
		);
		expect(plan.items.length).toBeGreaterThan(0);
		expect(plan.items.every((i) => i.reason === "focus")).toBe(true);
		expect(plan.items.every((i) => i.drillId.startsWith("p:E"))).toBe(true);
	});

	test("firstrun.mistakes-join: Mistake Drills of a newly Analysed Game join right after the current Drill", () => {
		const puzzles = Array.from({ length: 40 }, (_, i) =>
			puzzle(`P${i}`, 1500, ["advantage"]),
		);
		const base = input({ puzzles });
		const first = buildSession(base);
		const done = first.items
			.slice(0, 3)
			.map((item, i) => answer(item.drillId, at(9 * 3_600_000 + i), "good"));
		const current = first.items[3] ?? null;
		const shown = buildSession({ ...base, answers: done });
		const arrived = [
			mistake("g9", { endDay: 0 }),
			mistake("g8", { endDay: 0 }),
		];
		const rebuilt = buildSession({
			...base,
			drills: arrived,
			answers: done,
			previous: shown.items,
			current,
		});
		expect(ids(rebuilt).slice(0, 4)).toEqual(ids(first).slice(0, 4));
		expect(ids(rebuilt).slice(4, 6).sort()).toEqual(["m:g8:20", "m:g9:20"]);
		// The answered puzzles stay; the new Mistakes take the place of later puzzles.
		expect(rebuilt.items.slice(0, 3).every((i) => i.answered)).toBe(true);
		expect(rebuilt.items).toHaveLength(22);
	});

	test("firstrun.mistakes-join: during the verdict of a Drill answered Again, new Drills join right after it, not after its retry", () => {
		const puzzles = Array.from({ length: 40 }, (_, i) =>
			puzzle(`P${i}`, 1500, ["advantage"]),
		);
		const base = input({ puzzles, firstRun: true });
		const first = buildSession(base);
		const missed = first.items[0];
		if (!missed) throw new Error("no first item");
		const given = [answer(missed.drillId, at(9 * 3_600_000), "again")];
		const shown = buildSession({ ...base, answers: given });
		expect(shown.items.at(-1)).toEqual({
			drillId: missed.drillId,
			reason: "retry",
			answered: false,
		});
		const rebuilt = buildSession({
			...base,
			drills: [mistake("g9", { endDay: 0 })],
			answers: given,
			firstRun: false,
			previous: shown.items,
			current: { drillId: missed.drillId, reason: missed.reason },
		});
		expect(ids(rebuilt).slice(0, 2)).toEqual([missed.drillId, "m:g9:20"]);
	});

	test("session.resume: Drills answered today stay when new Drills fill the budget", () => {
		const puzzles = Array.from({ length: 40 }, (_, i) =>
			puzzle(`P${i}`, 1500, ["advantage"]),
		);
		const base = input({ puzzles });
		const first = buildSession(base);
		const done = first.items
			.slice(0, 5)
			.map((item, i) => answer(item.drillId, at(9 * 3_600_000 + i), "again"));
		const arrived = Array.from({ length: 40 }, (_, i) =>
			mistake(`g${i}`, { endDay: i }),
		);
		const rebuilt = buildSession({ ...base, drills: arrived, answers: done });
		const answered = rebuilt.items.filter(
			(i) => i.answered && i.reason !== "retry",
		);
		expect(answered.map((i) => i.drillId)).toEqual(ids(first).slice(0, 5));
		expect(byReason(rebuilt, "retry")).toHaveLength(5);
		expect(
			rebuilt.items.filter((i) => i.drillId.startsWith("m:")),
		).toHaveLength(22);
	});

	test("session.contents: a puzzle seen before today is not added again as new, and returns when due", () => {
		const puzzles = [
			puzzle("A", 1500, ["advantage"]),
			puzzle("B", 1500, ["advantage"]),
		];
		const seen: DrillInfo = {
			id: "p:A",
			kind: "puzzle",
			area: null,
			phase: null,
			addedAt: at(-200 * DAY_MS),
			gameEndTime: null,
		};
		const answers = [
			answer("p:A", at(-200 * DAY_MS), "good"),
			answer("p:A", at(-199 * DAY_MS), "good"),
			answer("p:A", at(-1 * DAY_MS + 5), "good"),
		];
		const plan = buildSession(input({ drills: [seen], puzzles, answers }));
		expect(ids(plan)).toEqual(["p:B"]);
	});

	test("session.time-budget: building a Session over 2,000 Drills and 5,000 Answers takes under 50 ms", () => {
		const drills = Array.from({ length: 2000 }, (_, i) =>
			mistake(`g${i}`, {
				endDay: (i % 300) + 1,
				area: CANDIDATES[i % 6],
				phase: (["opening", "middlegame", "endgame"] as const)[i % 3],
			}),
		);
		const answers: AnswerFact[] = [];
		for (let i = 0; i < 5000; i++) {
			const d = drills[i % 1500] as DrillInfo;
			answers.push(
				answer(
					d.id,
					at(-((i % 200) + 1) * DAY_MS + i),
					i % 5 === 0 ? "again" : "good",
				),
			);
		}
		const puzzles = Array.from({ length: 2000 }, (_, i) =>
			puzzle(`Z${i}`, 1300 + (i % 400), [i % 2 ? "endgame" : "middlegame"]),
		);
		const args = input({ drills, answers, puzzles, focus: "endgame" });
		buildSession(args); // warm the JIT, as a device that trains daily is
		const times: number[] = [];
		for (let i = 0; i < 5; i++) {
			const t = performance.now();
			buildSession(args);
			times.push(performance.now() - t);
		}
		times.sort((a, b) => a - b);
		// The median of five; the box is shared and loaded, so one slow run is not the build.
		console.log(
			`buildSession over 2,000 Drills: ${times.map((t) => t.toFixed(1)).join(", ")} ms`,
		);
		expect(times[2]).toBeLessThan(50);
	});
});
