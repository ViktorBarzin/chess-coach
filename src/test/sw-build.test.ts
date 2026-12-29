/**
 * The built service worker (`bun run build` first): it lands at /sw.js, the
 * URL the 002 worker had, and its precache manifest holds the app shell and
 * the engine with its wasm, so the app cold-starts and Missed Wins
 * play-outs run with no connection (spec 004 `offline.cold-start`,
 * `mirror.engine`), and the openings table's chunk, so the Repertoire page
 * names openings offline (spec 003 `opening-info.name`).
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { REQUIRED_PRECACHE, SKIP_WAITING } from "#/client/sw/precache";

const APP_DIR = resolve(import.meta.dir, "../..");
const BUILT = existsSync(resolve(APP_DIR, ".output/server/index.mjs"));
const WORKER = resolve(APP_DIR, ".output/public/sw.js");

/** The URLs of the precache manifest Workbox injected, as absolute paths. */
function precacheUrls(source: string): string[] {
	return [...source.matchAll(/["']?url["']?\s*:\s*["']([^"']+)["']/g)].map(
		(m) => new URL(m[1] ?? "", "https://app.example/").pathname,
	);
}

describe.skipIf(!BUILT)("the built service worker", () => {
	test("offline.cold-start mirror.engine: /sw.js precaches the shell, the engine and its wasm", () => {
		expect(existsSync(WORKER)).toBe(true);
		const source = readFileSync(WORKER, "utf8");
		expect(source).not.toContain("self.__WB_MANIFEST");
		const urls = precacheUrls(source);
		for (const path of REQUIRED_PRECACHE) expect(urls).toContain(path);
		// Hashed build files are precached too, but no API path ever is.
		expect(urls.some((u) => u.startsWith("/assets/"))).toBe(true);
		expect(urls.some((u) => /^\/(api|_serverFn)\//.test(u))).toBe(false);
	});

	test("003 opening-info.name offline.cold-start: /sw.js precaches the hashed chunk that holds the openings table, so names show offline", () => {
		const assets = resolve(APP_DIR, ".output/public/assets");
		// The table's own chunk: the file that holds a name only the table has.
		const chunks = readdirSync(assets).filter(
			(file) =>
				file.endsWith(".js") &&
				readFileSync(resolve(assets, file), "utf8").includes(
					"Sicilian Defense: Najdorf Variation, Polugaevsky Variation",
				),
		);
		expect(chunks).toHaveLength(1);
		const urls = precacheUrls(readFileSync(WORKER, "utf8"));
		expect(urls).toContain(`/assets/${chunks[0]}`);
	});

	test("safety.version-upgrade: the worker skips waiting only when the Player asks for the update", () => {
		const source = readFileSync(WORKER, "utf8");
		expect(source.match(/skipWaiting\(/g)).toHaveLength(1);
		expect(source).toContain(SKIP_WAITING);
	});
});
