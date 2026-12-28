/**
 * Fails when an acceptance scenario of a spec has no test. Usage:
 *
 *   bun scripts/check-scenario-tests.ts specs/001-games-and-analysis [...]
 *
 * Scenario IDs are the bold `**USn.m**` markers in each spec.md. A scenario
 * is covered when some test title starts with its ID: the first string
 * argument of `test(` or `it(` in src/**\/*.test.ts, scripts/**\/*.test.ts and
 * e2e/**\/*.spec.ts, or a pytest function in engine/tests/**\/test_*.py named
 * `test_us3_1_...` (US3.1, any case). Titles start
 * `<scenario or requirement ID> <requirement ID>: ...`.
 */
import { readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const TS_GLOBS = [
	"src/**/*.test.ts",
	"scripts/**/*.test.ts",
	"e2e/**/*.spec.ts",
];
const PY_GLOB = "engine/tests/**/test_*.py";

/** The scenario IDs of a spec, in order, without duplicates. */
export function scenarioIds(spec: string): string[] {
	const ids = [...spec.matchAll(/\*\*(US\d+\.\d+)\*\*/g)].map(
		(m) => m[1] ?? "",
	);
	return [...new Set(ids)];
}

/**
 * The titles of `test(...)` and `it(...)` calls, with modifiers such as
 * `.only`, `.skipIf(x)` or `.each(rows)`, but not `describe` blocks.
 */
export function testTitles(source: string): string[] {
	const call =
		/(?<![\w.$])(?:test|it)((?:\.\w+(?:\([^()]*\))?)*)\(\s*(["'`])((?:\\.|(?!\2)[^\\])*)\2/g;
	const titles: string[] = [];
	for (const match of source.matchAll(call)) {
		if (/\.describe\b/.test(match[1] ?? "")) continue;
		titles.push(match[3] ?? "");
	}
	return titles;
}

/** `def test_us3_1_x` names US3.1; these count as titles starting with it. */
export function pytestTitles(source: string): string[] {
	return [
		...source.matchAll(/^\s*(?:async\s+)?def\s+test_us(\d+)_(\d+)(?!\d)/gim),
	].map((m) => `US${m[1]}.${m[2]}`);
}

/** The IDs no title starts with. `US1.1` is not covered by a `US1.10` title. */
export function missingScenarios(ids: string[], titles: string[]): string[] {
	return ids.filter(
		(id) =>
			!titles.some(
				(title) =>
					title.startsWith(id) && !/^[\d.]?\d/.test(title.slice(id.length)),
			),
	);
}

function scan(root: string, pattern: string): string[] {
	return [
		...new Bun.Glob(pattern).scanSync({ cwd: root, onlyFiles: true }),
	].map((path) => join(root, path));
}

/** Every test title in the repo at `root`. */
export function repoTitles(root: string): string[] {
	const ts = TS_GLOBS.flatMap((glob) => scan(root, glob)).flatMap((file) =>
		testTitles(readFileSync(file, "utf8")),
	);
	const py = scan(root, PY_GLOB).flatMap((file) =>
		pytestTitles(readFileSync(file, "utf8")),
	);
	return [...ts, ...py];
}

function specFile(arg: string): string {
	return statSync(arg).isDirectory() ? join(arg, "spec.md") : arg;
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	if (args.length === 0) {
		console.error("usage: bun scripts/check-scenario-tests.ts <spec dir>...");
		process.exit(2);
	}
	const titles = repoTitles(resolve(import.meta.dir, ".."));
	let missing = 0;
	for (const arg of args) {
		const file = specFile(arg);
		const ids = scenarioIds(readFileSync(file, "utf8"));
		const gaps = missingScenarios(ids, titles);
		missing += gaps.length;
		console.log(
			`${file}: ${ids.length - gaps.length} of ${ids.length} scenarios have a test`,
		);
		for (const id of gaps) console.log(`  missing: ${id}`);
	}
	process.exit(missing === 0 ? 0 : 1);
}
