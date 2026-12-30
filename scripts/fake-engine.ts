/**
 * A stand-in for the Python engine worker, for e2e and quickstart runs:
 *
 *   DATABASE_URL=... FAKE_ENGINE_MS=100 bun scripts/fake-engine.ts
 *
 * It claims jobs with contract/sql/claim.sql, read from disk at start so the
 * fake and the worker never run different claim logic, and writes
 * deterministic synthetic results in the shapes contract/README.md fixes:
 *
 * - `game` jobs: one position_eval per ply 0..n. Every 7th move of the job
 *   Player's side drops 300 cp for the mover, so it is a Mistake; the eval
 *   then drifts back toward 0. `best` is a legal move other than the one
 *   played, `pv` up to 8 legal plies from it. Final positions follow the
 *   contract's terminal rules.
 * - `moves` jobs: one move_eval per legal move of the position.
 * - `position` jobs (003): one repertoire_eval row for the position key:
 *   `best` the first legal move in UCI order, `pv` up to 8 plies of first
 *   legal moves from it, `cp` 0; a terminal position follows the contract.
 *
 * - `combination` jobs: the line starts with the best stored move_eval of
 *   the Mistake (`bestMoveScore`), then the reply and the line's move at
 *   each later step are the first legal move in UCI order; the line's move
 *   scores cp 0 and every other move 300 cp worse for the mover, so only
 *   the line's move is right. `length` 3 unless the game ends; `tail_pv`
 *   up to 8 first legal plies. The Game's player_game rows take a new seq,
 *   as the worker's do.
 *
 * Each job's rows, its `done` status and (for a Game) the analysis row, with
 * the budget label (`deep` at priority 0, else `fast`) and every position
 * counted in plies_done, commit in one transaction with `NOTIFY engine_done`.
 * The claim itself sets started_at and notifies engine_claimed, as for the
 * worker. A job finishes in one step, so e2e stages "Analysing" through the
 * control API instead of the engine's progress. It takes FAKE_ENGINE_MS per job and
 * polls at that interval when the queue is empty.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createSqlClient } from "@viktorbarzin/pg";
import type { SQL } from "bun";
import { Chess } from "chess.js";

import { bestMoveScore } from "#/domain/solve";
import type { MoveScore } from "#/domain/training-types";
import { pgSettings } from "#/server/env.server";

const CLAIM_SQL = readFileSync(
	resolve(import.meta.dir, "../contract/sql/claim.sql"),
	"utf8",
);

/** Centipawns a planted Mistake costs the mover. */
const DROP_CP = 300;
/** Every this many moves of the Player's side, one is a Mistake. */
const EVERY = 7;
const PV_PLIES = 8;
const ENGINE_VERSION = "fake-engine";

interface ClaimedJob {
	id: string;
	kind: "game" | "moves" | "position" | "combination";
	target: string;
	player_id: string | null;
	priority: number;
}

interface PositionRow {
	ply: number;
	cp: number | null;
	mate: number | null;
	best: string | null;
	pv: string[];
}

interface MoveRow {
	uci: string;
	cp: number | null;
	mate: number | null;
}

function uci(m: { from: string; to: string; promotion?: string }): string {
	return `${m.from}${m.to}${m.promotion ?? ""}`;
}

/** Legal moves in UCI, sorted, so every choice below is deterministic. */
function legal(chess: Chess): string[] {
	return chess.moves({ verbose: true }).map(uci).sort();
}

function play(chess: Chess, move: string): void {
	chess.move({
		from: move.slice(0, 2),
		to: move.slice(2, 4),
		promotion: move.length > 4 ? move.slice(4) : undefined,
	});
}

function line(fen: string, first: string): string[] {
	const chess = new Chess(fen);
	const pv: string[] = [];
	let next: string | undefined = first;
	while (next !== undefined && pv.length < PV_PLIES) {
		play(chess, next);
		pv.push(next);
		next = legal(chess)[0];
	}
	return pv;
}

/** The synthetic position_eval rows of a Game, plies 0..n, from White's side. */
export function gameEvals(
	moves: string[],
	own: "white" | "black",
): PositionRow[] {
	const chess = new Chess();
	const rows: PositionRow[] = [];
	let cp = 20;
	let ownMoves = 0;
	for (let ply = 0; ply <= moves.length; ply++) {
		const options = legal(chess);
		const played = moves[ply];
		if (options.length === 0) {
			rows.push(
				chess.isCheckmate()
					? { ply, cp: null, mate: 0, best: null, pv: [] }
					: { ply, cp: 0, mate: null, best: null, pv: [] },
			);
			break;
		}
		const best = options.find((m) => m !== played) ?? (options[0] as string);
		rows.push({ ply, cp, mate: null, best, pv: line(chess.fen(), best) });
		if (played === undefined) break;

		const mover = ply % 2 === 0 ? "white" : "black";
		const sign = mover === "white" ? 1 : -1;
		if (mover === own) ownMoves += 1;
		cp =
			mover === own && ownMoves % EVERY === 0
				? cp - sign * DROP_CP
				: Math.round((cp * 2) / 3);
		play(chess, played);
	}
	return rows;
}

type Score = { cp: number | null; mate: number | null };

/**
 * The synthetic move_eval rows of the position before `ply`, given the
 * stored evals of that position and the next: the played move scores the
 * next position, every other move the position itself minus 50 cp for the
 * mover, and a mating move as mate in 1.
 */
export function moveEvals(
	moves: string[],
	ply: number,
	before: Score,
	after: Score | null,
): MoveRow[] {
	const chess = new Chess();
	for (const move of moves.slice(0, ply)) play(chess, move);
	const sign = chess.turn() === "w" ? 1 : -1;
	return legal(chess).map((move) => {
		const next = new Chess(chess.fen());
		play(next, move);
		if (next.isCheckmate()) return { uci: move, cp: null, mate: sign };
		if (move === moves[ply] && after) return { uci: move, ...after };
		return { uci: move, cp: (before.cp ?? 0) - sign * 50, mate: null };
	});
}

/** The synthetic repertoire_eval row of a position key (spec 003). */
export function positionEval(positionKey: string): Omit<PositionRow, "ply"> {
	const chess = new Chess(`${positionKey} 0 1`);
	const best = legal(chess)[0];
	if (best === undefined)
		return chess.isCheckmate()
			? { cp: null, mate: 0, best: null, pv: [] }
			: { cp: 0, mate: null, best: null, pv: [] };
	return { cp: 0, mate: null, best, pv: line(chess.fen(), best) };
}

/** One later Player move of a synthetic Combination. */
export interface FakeComboStep {
	step: 2 | 3;
	reply: string;
	fen: string;
	lineMove: string;
	moveEvals: MoveScore[];
}

/** Cp the fake scores every move but the line's worse, for the mover. */
const COMBO_WRONG_CP = 300;

/**
 * The synthetic Combination of the Mistake position `fen`, given its
 * stored move scores (sorted by uci): see the header.
 */
export function combination(
	fen: string,
	firstMoves: MoveScore[],
): { length: 1 | 2 | 3; steps: FakeComboStep[]; tailPv: string[] } {
	const chess = new Chess(fen);
	const colour = chess.turn() === "w" ? "white" : "black";
	const sign = colour === "white" ? 1 : -1;
	play(chess, bestMoveScore(firstMoves, colour).uci);
	const steps: FakeComboStep[] = [];
	for (const step of [2, 3] as const) {
		const reply = legal(chess)[0];
		if (reply === undefined) break;
		play(chess, reply);
		const options = legal(chess);
		const lineMove = options[0];
		if (lineMove === undefined) break;
		steps.push({
			step,
			reply,
			fen: chess.fen(),
			lineMove,
			moveEvals: options.map((uci) => ({
				uci,
				cp: uci === lineMove ? 0 : -sign * COMBO_WRONG_CP,
				mate: null,
			})),
		});
		play(chess, lineMove);
	}
	const next = legal(chess)[0];
	return {
		length: (1 + steps.length) as 1 | 2 | 3,
		steps,
		tailPv: next === undefined ? [] : line(chess.fen(), next),
	};
}

async function finish(tx: SQL, jobId: string): Promise<void> {
	await tx`
		update engine_job set status = 'done', finished_at = now()
		where id = ${jobId}
	`;
	await tx`select pg_notify('engine_done', ${jobId})`;
}

/** The budgets the worker would use; a priority-0 `game` job gets the new-Game one (contract/README.md). */
async function budget(
	sql: SQL,
): Promise<{ nodes: number; deepNodes: number; moveNodes: number }> {
	const rows = (await sql`
		select key, value from app_setting
		where key in ('engine.nodes', 'engine.deep_nodes', 'engine.move_nodes')
	`) as { key: string; value: unknown }[];
	const get = (key: string) => Number(rows.find((r) => r.key === key)?.value);
	return {
		nodes: get("engine.nodes"),
		deepNodes: get("engine.deep_nodes"),
		moveNodes: get("engine.move_nodes"),
	};
}

async function ownColour(
	sql: SQL,
	gameId: string,
	playerId: string | null,
): Promise<"white" | "black"> {
	const [row] = (await sql`
		select colour from player_game
		where game_id = ${gameId} and player_id = ${playerId ?? ""}
	`) as { colour: "white" | "black" }[];
	return row?.colour ?? "white";
}

/** Claim one job and finish it; false when the queue is empty. */
export async function runOnce(sql: SQL): Promise<boolean> {
	const [cls] = (await sql`
		select min(priority)::int as p from engine_job where status = 'queued'
	`) as { p: number | null }[];
	if (cls?.p === null || cls?.p === undefined) return false;
	const [job] = (await sql.unsafe(CLAIM_SQL, [cls.p])) as ClaimedJob[];
	if (!job) return false;

	const { nodes, deepNodes, moveNodes } = await budget(sql);
	if (job.kind === "position") {
		const row = positionEval(job.target);
		await sql.begin(async (tx) => {
			await tx`
				insert into repertoire_eval (position_key, cp, mate, best, pv, nodes)
				values (${job.target}, ${row.cp}, ${row.mate}, ${row.best}, ${tx.array(row.pv, "text")}, ${nodes})
				on conflict (position_key) do update set
					cp = excluded.cp, mate = excluded.mate, best = excluded.best,
					pv = excluded.pv, nodes = excluded.nodes
			`;
			await finish(tx, job.id);
		});
		return true;
	}
	if (job.kind === "combination") {
		await runCombination(sql, job, nodes, moveNodes);
		return true;
	}
	const gameId = job.target.split(":")[0] as string;
	const [game] = (await sql`
		select moves from game where id = ${gameId}
	`) as { moves: string[] }[];
	if (!game) throw new Error(`fake engine: no game ${gameId}`);
	const own = await ownColour(sql, gameId, job.player_id);
	const ply = Number(job.target.split(":")[1]);
	const stored =
		job.kind === "moves"
			? ((await sql`
					select ply, cp, mate from position_eval
					where game_id = ${gameId} and ply in (${ply}, ${ply + 1})
				`) as (Score & { ply: number })[])
			: [];

	await sql.begin(async (tx) => {
		if (job.kind === "game") {
			for (const row of gameEvals(game.moves, own))
				await tx`
					insert into position_eval (game_id, ply, cp, mate, best, pv)
					values (${gameId}, ${row.ply}, ${row.cp}, ${row.mate}, ${row.best}, ${tx.array(row.pv, "text")})
					on conflict (game_id, ply) do update set
						cp = excluded.cp, mate = excluded.mate,
						best = excluded.best, pv = excluded.pv
				`;
			const deep = job.priority === 0;
			await tx`
				insert into analysis
					(game_id, state, nodes, engine_version, finished_at, budget, plies_done)
				values (
					${gameId}, 'done', ${deep ? deepNodes : nodes}, ${ENGINE_VERSION}, now(),
					${deep ? "deep" : "fast"}, ${game.moves.length + 1}
				)
				on conflict (game_id) do update set
					state = 'done', nodes = excluded.nodes,
					engine_version = excluded.engine_version, finished_at = now(),
					budget = excluded.budget, plies_done = excluded.plies_done
			`;
		} else if (job.kind === "moves") {
			const before = stored.find((r) => r.ply === ply);
			if (!before) throw new Error(`fake engine: no eval of ${job.target}`);
			const after = stored.find((r) => r.ply === ply + 1) ?? null;
			for (const row of moveEvals(game.moves, ply, before, after))
				await tx`
					insert into move_eval (game_id, ply, uci, cp, mate, nodes)
					values (${gameId}, ${ply}, ${row.uci}, ${row.cp}, ${row.mate}, ${moveNodes})
					on conflict (game_id, ply, uci) do update set
						cp = excluded.cp, mate = excluded.mate, nodes = excluded.nodes
				`;
		}
		await finish(tx, job.id);
	});
	return true;
}

async function runCombination(
	sql: SQL,
	job: ClaimedJob,
	nodes: number,
	moveNodes: number,
): Promise<void> {
	const [gameId, plyText] = job.target.split(":") as [string, string];
	const ply = Number(plyText);
	const [game] = (await sql`
		select moves from game where id = ${gameId}
	`) as { moves: string[] }[];
	if (!game) throw new Error(`fake engine: no game ${gameId}`);
	const chess = new Chess();
	for (const move of game.moves.slice(0, ply)) play(chess, move);
	const first = (await sql`
		select uci, cp, mate from move_eval
		where game_id = ${gameId} and ply = ${ply} order by uci
	`) as MoveScore[];
	if (first.length === 0)
		throw new Error(`fake engine: no move_eval of ${job.target}`);
	const combo = combination(chess.fen(), first);
	await sql.begin(async (tx) => {
		await tx`delete from combination_move_eval where game_id = ${gameId} and ply = ${ply}`;
		await tx`delete from combination_step where game_id = ${gameId} and ply = ${ply}`;
		await tx`
			insert into combination (game_id, ply, length, tail_pv, nodes, engine_version)
			values (${gameId}, ${ply}, ${combo.length}, ${tx.array(combo.tailPv, "text")}, ${nodes}, ${ENGINE_VERSION})
			on conflict (game_id, ply) do update set
				length = excluded.length, tail_pv = excluded.tail_pv,
				nodes = excluded.nodes, engine_version = excluded.engine_version
		`;
		for (const s of combo.steps) {
			await tx`
				insert into combination_step (game_id, ply, step, reply, fen, line_move)
				values (${gameId}, ${ply}, ${s.step}, ${s.reply}, ${s.fen}, ${s.lineMove})
			`;
			for (const e of s.moveEvals)
				await tx`
					insert into combination_move_eval (game_id, ply, step, uci, cp, mate, nodes)
					values (${gameId}, ${ply}, ${s.step}, ${e.uci}, ${e.cp}, ${e.mate}, ${moveNodes})
				`;
		}
		await tx`
			update player_game set seq = nextval('change_seq') where game_id = ${gameId}
		`;
		await finish(tx, job.id);
	});
}

/** Finish every queued job; returns how many ran. */
export async function drain(sql: SQL): Promise<number> {
	let ran = 0;
	while (await runOnce(sql)) ran += 1;
	return ran;
}

if (import.meta.main) {
	const ms = Number(process.env.FAKE_ENGINE_MS ?? "100");
	const sql = createSqlClient(pgSettings(), { max: 1 });
	let running = true;
	const stop = () => {
		running = false;
	};
	process.on("SIGTERM", stop);
	process.on("SIGINT", stop);
	console.log(`fake engine: one job per ${ms} ms`);
	while (running) {
		const worked = await runOnce(sql);
		await Bun.sleep(ms);
		if (worked) console.log("fake engine: job done");
	}
	await sql.close();
}
