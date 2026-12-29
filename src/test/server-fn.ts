/**
 * Calls a server function of the built server over HTTP, as the page does,
 * for tests that start one. The server renders every page as the same
 * client-only shell (TSS_SHELL in vite.config.ts), so what a page shows a
 * person is decided on the device from what these functions answer; tests
 * check identity and access through them.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fromCrossJSON, toJSONAsync } from "seroval";

/**
 * The id the build gave server function `name` (its exported name), read
 * from the server bundle's function table in `.output/server/_ssr`.
 */
export function serverFnId(appDir: string, name: string): string {
	const dir = join(appDir, ".output/server/_ssr");
	const pattern = new RegExp(
		`"([0-9a-f]{64}(?:_\\d+)?)":\\s*\\{\\s*functionName:\\s*"${name}_createServerFn_handler"`,
	);
	for (const file of readdirSync(dir)) {
		if (!file.endsWith(".mjs")) continue;
		const id = pattern.exec(readFileSync(join(dir, file), "utf8"))?.[1];
		if (id) return id;
	}
	throw new Error(`no server function ${name} in ${dir}`);
}

export interface ServerFnAnswer<T> {
	status: number;
	/** The returned value, deserialized; undefined when it threw. */
	value: T;
	/** What it threw: the deserialized error, or the body when not seroval. */
	error: unknown;
}

/** GET or POST `/_serverFn/<id>` with `data`, as Start's client fetcher does. */
export async function callServerFn<T>(
	origin: string,
	id: string,
	options: {
		method: "GET" | "POST";
		data?: unknown;
		headers?: Record<string, string>;
	},
): Promise<ServerFnAnswer<T>> {
	const payload =
		options.data === undefined
			? undefined
			: JSON.stringify(await toJSONAsync({ data: options.data }));
	const url = new URL(`/_serverFn/${id}`, origin);
	if (options.method === "GET" && payload !== undefined)
		url.searchParams.set("payload", payload);
	const res = await fetch(url, {
		method: options.method,
		redirect: "manual",
		headers: {
			...options.headers,
			"x-tsr-serverFn": "true",
			accept: "application/json",
			...(options.method === "POST"
				? { "content-type": "application/json" }
				: {}),
		},
		body: options.method === "POST" ? (payload ?? "{}") : undefined,
	});
	const text = await res.text();
	let answer: { result?: unknown; error?: unknown };
	try {
		answer = fromCrossJSON(JSON.parse(text), { refs: new Map() }) as {
			result?: unknown;
			error?: unknown;
		};
	} catch {
		// Not seroval: a plain error body, kept as text.
		answer = { error: text };
	}
	return { status: res.status, value: answer.result as T, error: answer.error };
}
