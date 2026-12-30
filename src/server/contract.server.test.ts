/**
 * The engine contract from the TypeScript side: every fixture the Python
 * worker's suite produces (contract/fixtures/evals) parses into the domain's
 * PositionEval and MoveEval, and keeps the shape contract/README.md fixes.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Chess } from "chess.js";
import { z } from "zod";

import { bestMoveScore } from "#/domain/solve";
import type { MoveEval, PositionEval } from "#/domain/types";

const FIXTURES = resolve(import.meta.dir, "../../contract/fixtures");
const PV_MIN = 8;

const score = {
	cp: z.number().int().nullable(),
	mate: z.number().int().nullable(),
};
const uci = z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/);

const evalsFile = z.object({
	gameId: z.string().min(1),
	nodes: z.number().int().positive(),
	engineVersion: z.string().min(1),
	positions: z.array(
		z.object({
			ply: z.number().int().nonnegative(),
			...score,
			best: uci.nullable(),
			pv: z.array(uci),
		}),
	),
	moves: z.record(
		z.string().regex(/^\d+$/),
		z.array(z.object({ uci, ...score, nodes: z.number().int().positive() })),
	),
});

const gameFile = z.object({ id: z.string().min(1), moves: z.array(uci) });

function play(chess: Chess, move: string): void {
	chess.move({
		from: move.slice(0, 2),
		to: move.slice(2, 4),
		promotion: move.length > 4 ? move.slice(4) : undefined,
	});
}

function legal(chess: Chess): string[] {
	return chess
		.moves({ verbose: true })
		.map((m) => `${m.from}${m.to}${m.promotion ?? ""}`)
		.sort();
}

const names = readdirSync(resolve(FIXTURES, "evals")).filter((f) =>
	f.endsWith(".json"),
);

describe("engine contract fixtures", () => {
	test("analysis.best-line: the engine's suite has written eval fixtures", () => {
		expect(names.length).toBeGreaterThan(0);
	});

	for (const name of names) {
		test(`analysis.best-line: ${name} parses and keeps a best line of ${PV_MIN} plies where the Game allows`, () => {
			const evals = evalsFile.parse(
				JSON.parse(readFileSync(resolve(FIXTURES, "evals", name), "utf8")),
			);
			const g = gameFile.parse(
				JSON.parse(readFileSync(resolve(FIXTURES, "games", name), "utf8")),
			);
			expect(evals.gameId).toBe(g.id);

			const positions: PositionEval[] = evals.positions;
			expect(positions.map((p) => p.ply)).toEqual(
				g.moves.map((_, i) => i).concat(g.moves.length),
			);

			const chess = new Chess();
			for (const p of positions) {
				const options = legal(chess);
				if (options.length === 0) {
					// Terminal: mate = 0 when checkmated, else a draw at cp 0.
					expect(p).toMatchObject(
						chess.isCheckmate()
							? { cp: null, mate: 0, best: null, pv: [] }
							: { cp: 0, mate: null, best: null, pv: [] },
					);
				} else {
					expect((p.cp === null) !== (p.mate === null)).toBe(true);
					expect(options).toContain(p.best as string);
					expect(p.pv[0]).toBe(p.best as string);
					const line = new Chess(chess.fen());
					for (const move of p.pv) {
						expect(legal(line)).toContain(move);
						play(line, move);
					}
					if (p.pv.length < PV_MIN) expect(line.isGameOver()).toBe(true);
				}
				const next = g.moves[p.ply];
				if (next !== undefined) play(chess, next);
			}

			for (const [plyKey, rows] of Object.entries(evals.moves)) {
				const ply = Number(plyKey);
				const at = new Chess();
				for (const move of g.moves.slice(0, ply)) play(at, move);
				const moves: MoveEval[] = rows.map((r) => ({ ...r, ply }));
				expect(moves.map((m) => m.uci).sort()).toEqual(legal(at));
				for (const m of moves)
					expect((m.cp === null) !== (m.mate === null)).toBe(true);
			}
		});
	}
});

describe("engine contract: best-move order", () => {
	const order = z
		.object({
			cases: z.array(
				z.object({
					name: z.string(),
					colour: z.enum(["white", "black"]),
					moves: z.array(z.object({ uci, ...score })),
					best: uci,
				}),
			),
		})
		.parse(
			JSON.parse(
				readFileSync(resolve(FIXTURES, "best-move-order.json"), "utf8"),
			),
		);
	for (const c of order.cases)
		test(`analysis.combination-checks: bestMoveScore picks the fixture's best move, ${c.name}`, () => {
			expect(bestMoveScore(c.moves, c.colour).uci).toBe(c.best);
		});
});
