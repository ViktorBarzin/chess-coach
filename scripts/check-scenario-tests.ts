/**
 * Fails when an acceptance scenario of a spec has no test. Usage:
 *
 *   bun scripts/check-scenario-tests.ts specs/001-games-and-analysis [...]
 *
 * Scenario IDs are the bold `**USn.m**` markers in each spec.md. They repeat
 * across specs (001 and 002 both have a US1.1), so a scenario of spec NNN
 * (the leading digits of the spec dir's name) is covered only by a test
 * title that starts `NNN USn.m`, followed by neither a digit nor a dot: the
 * first string argument of `test(` or `it(` in src/**\/*.test.ts(x),
 * scripts/**\/*.test.ts and e2e/**\/*.spec.ts, or a pytest function in
 * engine/tests/**\/test_*.py named `test_NNN_usn_m_...` (any case). Titles
 * start `<spec number> <scenario ID> <requirement ID>: ...`.
 *
 * It also fails when a title names a scenario of a checked spec that the
 * spec no longer has, such as a test left behind when a scenario was
 * removed or renumbered.
 */
import { readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const TS_GLOBS = [
	"src/**/*.test.ts",
	"src/**/*.test.tsx",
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

/** `def test_002_us3_1_x` names spec 002's US3.1, as the title `002 US3.1`. */
export function pytestTitles(source: string): string[] {
	return [
		...source.matchAll(
			/^\s*(?:async\s+)?def\s+test_(\d+)_us(\d+)_(\d+)(?!\d)/gim,
		),
	].map((m) => `${m[1]} US${m[2]}.${m[3]}`);
}

/** The spec number of a spec dir or spec.md path: `002` of `specs/002-training`. */
export function specNumber(path: string): string {
	const dir =
		basename(path) === "spec.md" ? basename(dirname(path)) : basename(path);
	const number = /^(\d+)/.exec(dir)?.[1];
	if (number === undefined)
		throw new Error(`${path}: the spec dir name must start with its number`);
	return number;
}

/**
 * The IDs of spec `spec` that no title starts with. `002 US1.1` is not
 * covered by `001 US1.1`, `002 US1.10` or `002 US1.1.2`.
 */
export function missingScenarios(
	spec: string,
	ids: string[],
	titles: string[],
): string[] {
	return ids.filter((id) => {
		const prefix = `${spec} ${id}`;
		return !titles.some(
			(title) =>
				title.startsWith(prefix) && !/^[\d.]/.test(title.slice(prefix.length)),
		);
	});
}

/**
 * The titles that start `NNN USn.m`, with NNN the spec `spec`, whose ID is
 * not among the spec's `ids`: tests of a removed or renumbered scenario.
 */
export function staleScenarios(
	spec: string,
	ids: string[],
	titles: string[],
): string[] {
	const known = new Set(ids);
	return titles.filter((title) => {
		const id = new RegExp(`^${spec} (US\\d+\\.\\d+)(?![\\d.])`).exec(
			title,
		)?.[1];
		return id !== undefined && !known.has(id);
	});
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
	let failures = 0;
	for (const arg of args) {
		const file = specFile(arg);
		const ids = scenarioIds(readFileSync(file, "utf8"));
		const spec = specNumber(file);
		const gaps = missingScenarios(spec, ids, titles);
		const stale = staleScenarios(spec, ids, titles);
		failures += gaps.length + stale.length;
		console.log(
			`${file}: ${ids.length - gaps.length} of ${ids.length} scenarios have a test`,
		);
		for (const id of gaps) console.log(`  missing: ${id}`);
		for (const title of stale)
			console.log(`  no such scenario in the spec: ${title}`);
	}
	process.exit(failures === 0 ? 0 : 1);
}
