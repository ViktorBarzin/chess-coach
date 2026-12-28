/**
 * Copies the on-device engine into public/engine/ before `vite build`
 * (plan 002, research R2): the lite single-threaded build of nmrugg's
 * stockfish.js (about 1.7 MB, no SharedArrayBuffer, so no cross-origin
 * isolation), its licence, and SOURCE.txt with where its source is. The
 * engine is GPL v3; the app serves it as a separate file and links its
 * source. public/engine/ is generated and ignored by git.
 *
 *   bun scripts/copy-engine.ts
 */
import {
	copyFileSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import { ENGINE_NAME } from "../src/client/engine/asset";

const root = resolve(import.meta.dir, "..");
const pkgDir = dirname(Bun.resolveSync("stockfish/package.json", root));
const out = join(root, "public", "engine");

function only(pattern: string): string {
	const found = [
		...new Bun.Glob(pattern).scanSync({ cwd: pkgDir, onlyFiles: true }),
	];
	if (found.length !== 1)
		throw new Error(
			`expected one ${pattern} in ${pkgDir}, found ${found.length}: ${found.join(", ")}`,
		);
	return join(pkgDir, found[0] ?? "");
}

// The js loads its wasm by its own name with .wasm, so both get the fixed
// name ENGINE_URL uses.
const js = only("**/stockfish-*-lite-single*.js");
const wasm = only(`**/${basename(js, ".js")}.wasm`);
const licence = only("Copying.txt");
const { version } = JSON.parse(
	readFileSync(join(pkgDir, "package.json"), "utf8"),
) as { version: string };

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
copyFileSync(js, join(out, `${ENGINE_NAME}.js`));
copyFileSync(wasm, join(out, `${ENGINE_NAME}.wasm`));
copyFileSync(licence, join(out, basename(licence)));
writeFileSync(
	join(out, "SOURCE.txt"),
	[
		`Stockfish.js ${version}, the lite single-threaded build (${basename(js)}).`,
		"Licence: GNU General Public License v3, see Copying.txt.",
		"Source: https://github.com/nmrugg/stockfish.js",
		`Package: https://www.npmjs.com/package/stockfish/v/${version}`,
		"Engine: https://github.com/official-stockfish/Stockfish",
		"",
	].join("\n"),
);
console.log(
	`engine: ${basename(js)} and its wasm copied to public/engine/ as ${ENGINE_NAME}.js`,
);
