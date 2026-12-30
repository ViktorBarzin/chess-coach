/**
 * Seeds a local database for specs/003-repertoire/quickstart.md: the Player
 * `openings` (the dev user `DEV_USER=openings`) with the Linked Account
 * `openingplayer`, its 60 fixture Games (test/fixtures/chesscom/
 * openingplayer.json) Analysed by the fake engine's evaluations, the
 * Backfill done, and the Repertoire built with its Opening Drills.
 *
 *   DATABASE_URL=... bun run seed:repertoire
 *   DATABASE_URL=... bun run seed:repertoire -- --due <drill id> [--due <drill id> ...]
 *
 * Fakes only: the build runs the app's own explorer job against an
 * in-process fake explorer (scripts/fake-explorer.ts, synthetic or saved
 * answers) and the fake engine (scripts/fake-engine.ts) for the Repertoire
 * positions no Game reached. It never calls lichess or chess.com. A second
 * run changes nothing.
 *
 * `--due` makes those Drills due today: each gets one Good Answer made 60
 * days ago, as if the Player last trained them then. It prints the Opening
 * Drill IDs to choose from.
 */
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { SQL } from "bun";
import { and, asc, eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";

import { colourOf, parseGame } from "#/server/chesscom.server";
import * as schema from "#/server/db/schema.server";
import type { Db } from "#/server/db.server";
import { ExplorerGate, runExplorerJob } from "#/server/explorer.server";
import type {
	JobDeps,
	JobPayloads,
	QueueName,
} from "#/server/jobs/queues.server";
import { buildForPlayer } from "#/server/repertoire.server";

import { drain, gameEvals } from "./fake-engine";
import { startFakeExplorer } from "./fake-explorer";

const PLAYER = "openings";
const USERNAME = "openingplayer";
/** Never sent anywhere but the in-process fake explorer. */
const FAKE_TOKEN = "seed-fake-token";
const MAX_ROUNDS = 12;
const DAY_MS = 86_400_000;

const { values } = parseArgs({
	args: Bun.argv.slice(2),
	options: { due: { type: "string", multiple: true, default: [] } },
	// A second id after one --due is an error, not silently dropped.
	allowPositionals: false,
});

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point at the local database");
const client = new SQL(url);
const db = drizzle({ client, schema }) as unknown as Db;
const now = new Date();

// The Player, their account and its Games, as the import and the engine
// would leave them.
const fixture = (await Bun.file(
	resolve(import.meta.dir, "../test/fixtures/chesscom/openingplayer.json"),
).json()) as { months: Record<string, unknown[]> };
const games = Object.values(fixture.months)
	.flat()
	.map(parseGame)
	.flatMap((r) => ("game" in r ? [r.game] : []));

await db.insert(schema.player).values({ id: PLAYER }).onConflictDoNothing();
await db
	.insert(schema.linkedAccount)
	.values({
		playerId: PLAYER,
		username: USERNAME,
		active: true,
		backfillTotal: games.length,
		backfillState: "done",
		lastCheckAt: now,
	})
	.onConflictDoNothing();
for (const g of games) {
	const colour = colourOf(g, USERNAME);
	await db.insert(schema.game).values(g).onConflictDoNothing();
	await db
		.insert(schema.analysis)
		.values({
			gameId: g.id,
			state: "done",
			nodes: 100_000,
			engineVersion: "fake-engine",
			finishedAt: g.endTime,
			derivedAt: g.endTime,
			// Backfill Games are searched at the fast budget (005 `report.quick-note`).
			budget: "fast",
		})
		.onConflictDoNothing();
	await db
		.insert(schema.playerGame)
		.values({
			playerId: PLAYER,
			gameId: g.id,
			username: USERNAME,
			colour,
			source: "backfill",
		})
		.onConflictDoNothing();
	const evals = gameEvals(g.moves, colour);
	await db
		.insert(schema.positionEval)
		.values(evals.map((e) => ({ gameId: g.id, ...e })))
		.onConflictDoNothing();
}

// Build until the explorer answers and engine evaluations it asks for are
// all in: each round runs the jobs the build queued, against fakes.
process.env.LICHESS_TOKEN = FAKE_TOKEN;
const explorer = await startFakeExplorer({ token: FAKE_TOKEN });
const gate = new ExplorerGate();
let queued: { queue: QueueName; data: unknown }[] = [];
const deps: JobDeps = {
	db,
	now: () => new Date(),
	send: async (queue, data) => {
		queued.push({ queue, data });
	},
};
let rounds = 0;
let explorerAnswers = 0;
let positions = 0;
for (; rounds < MAX_ROUNDS; rounds++) {
	queued = [];
	const { changed } = await buildForPlayer(deps, PLAYER);
	const asks = queued.filter((q) => q.queue === "explorer");
	for (const ask of asks)
		await runExplorerJob(deps, ask.data as JobPayloads["explorer"], {
			fetch,
			token: () => FAKE_TOKEN,
			baseUrl: () => explorer.url,
			sleep: async () => {},
			gate,
		});
	const evaluated = await drain(client);
	explorerAnswers += asks.length;
	positions += evaluated;
	if (!changed && asks.length === 0 && evaluated === 0) break;
}
await explorer.stop();

for (const drillId of values.due ?? []) {
	await db.insert(schema.logEntry).values({
		id: crypto.randomUUID(),
		playerId: PLAYER,
		kind: "answer",
		madeAt: new Date(now.getTime() - 60 * DAY_MS),
		deviceId: "seed",
		payload: {
			drillId,
			moves: [],
			ms: 3000,
			solved: true,
			grade: "good",
			rule: "none",
		},
	});
}

const drills = await db
	.select({ id: schema.drill.id })
	.from(schema.drill)
	.where(
		and(
			eq(schema.drill.playerId, PLAYER),
			eq(schema.drill.kind, "opening"),
			isNull(schema.drill.retiredAt),
		),
	)
	.orderBy(asc(schema.drill.id));
console.log(
	`seeded Player ${PLAYER}: ${games.length} Games, Repertoire built in ${rounds + 1} rounds (${explorerAnswers} fake explorer answers, ${positions} fake engine positions), ${drills.length} Opening Drills, ${values.due?.length ?? 0} made due`,
);
for (const d of drills.slice(0, 10)) console.log(`  ${d.id}`);
if (drills.length > 10) console.log(`  ... and ${drills.length - 10} more`);
await client.close();
process.exit(0);
