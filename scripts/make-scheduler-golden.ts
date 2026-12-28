/**
 * Writes src/domain/scheduler.golden.json: 500 seeded Answer sequences and
 * the due date `replay` gives each (`schedule.same-result`). Run it only
 * together with a SCHEDULER_VERSION bump, with the reason in the commit:
 *
 *   bun scripts/make-scheduler-golden.ts
 *
 * The sequences come from a fixed seed, so a rerun with an unchanged
 * scheduler writes the same file.
 */
import { join } from "node:path";
import { replay, SCHEDULER_VERSION } from "../src/domain/scheduler";
import type { AnswerFact, Grade } from "../src/domain/training-types";

/** One Answer as `[id, madeAt, grade]`, short so the file stays small. */
export type GoldenAnswer = [id: string, madeAt: string, grade: Grade];

export interface GoldenCase {
	answers: GoldenAnswer[];
	due: string;
}

/** The Answer facts of a case; `drillId` and `ms` do not affect the date. */
export function caseAnswers(c: GoldenCase): AnswerFact[] {
	return c.answers.map(([id, madeAt, grade]) => ({
		id,
		drillId: "m:golden:1",
		madeAt,
		grade,
		ms: 0,
	}));
}

export interface GoldenFile {
	version: number;
	cases: GoldenCase[];
}

const CASES = 500;
const START = Date.parse("2026-01-01T08:00:00.000Z");
const MINUTE = 60_000;
const GRADES: readonly Grade[] = ["again", "hard", "good"];
/** Gaps between Answers: within a Session, the next day, weeks, months. */
const GAPS_MIN: readonly number[] = [1, 10, 60 * 20, 60 * 24 * 3, 60 * 24 * 30];

/** mulberry32: a small seeded PRNG, the same on every machine. */
function rng(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

export function goldenCases(): GoldenCase[] {
	const random = rng(2002);
	const pick = <T>(xs: readonly T[]): T =>
		xs[Math.floor(random() * xs.length)] as T;
	const cases: GoldenCase[] = [];
	for (let c = 0; c < CASES; c++) {
		const length = 1 + Math.floor(random() * 12);
		let at = START + Math.floor(random() * 365 * 24 * 60) * MINUTE;
		const answers: GoldenAnswer[] = [];
		for (let i = 0; i < length; i++) {
			// Some Answers share an instant, so the id tie-break is covered.
			if (i > 0 && random() >= 0.05) {
				at += Math.max(1, Math.floor(pick(GAPS_MIN) * random())) * MINUTE;
			}
			answers.push([`a${c}-${i}`, new Date(at).toISOString(), pick(GRADES)]);
		}
		// Hand the scheduler a shuffled copy: it must sort by itself.
		const shuffled = [...answers].sort(() => random() - 0.5);
		const golden: GoldenCase = { answers: shuffled, due: "" };
		golden.due = replay(caseAnswers(golden)).due.toISOString();
		cases.push(golden);
	}
	return cases;
}

if (import.meta.main) {
	const file: GoldenFile = { version: SCHEDULER_VERSION, cases: goldenCases() };
	const path = join(import.meta.dir, "../src/domain/scheduler.golden.json");
	await Bun.write(path, `${JSON.stringify(file, null, "\t")}\n`);
	// Lay it out as `bun run check` wants, so the file needs no hand edit.
	const format = Bun.spawnSync(["bunx", "biome", "format", "--write", path], {
		stderr: "inherit",
	});
	if (format.exitCode !== 0) throw new Error("biome format failed");
	console.log(`wrote ${file.cases.length} cases to ${path}`);
}
