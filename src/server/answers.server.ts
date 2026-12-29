/**
 * Answers (`answer.records`, `answer.immutable`): one `log_entry` of kind
 * `answer` per attempt at a Drill, in the Player log of ADR 0002. An entry's
 * id is made on the device, so a resend stores nothing new; rows are never
 * updated or deleted, except all together when the Player is deleted.
 * Sending and merging Answers from the device is 004's protocol; this is the
 * write path it lands on.
 */
import { and, eq } from "drizzle-orm";
import { z } from "zod";

import { parseDrillId } from "#/domain/drill-id";
import { puzzlePhase } from "#/domain/puzzle-themes";
import type { AnswerPayload } from "#/domain/training-types";
import { queryKeys } from "#/lib/query-keys";
import {
	drill,
	logEntry,
	mistake,
	playerGame,
	puzzle,
} from "#/server/db/schema.server";
import type { Db, Tx } from "#/server/db.server";
import { realtime } from "#/server/realtime.server";

const uciMove = z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/, "not UCI");

/** AnswerPayload, exactly: unknown keys are refused. */
export const answerPayloadSchema = z.strictObject({
	drillId: z.string().min(3).max(200),
	moves: z.array(uciMove).max(64),
	ms: z.int().min(0).max(86_400_000),
	solved: z.boolean(),
	grade: z.enum(["again", "hard", "good"]),
	rule: z.enum(["none", "rushed_wait", "clock", "playout"]),
	timedOut: z.literal(true).optional(),
	wrongTry: z.literal(true).optional(),
	hints: z.union([z.literal(1), z.literal(2)]).optional(),
	shown: z.literal(true).optional(),
	playout: z
		.strictObject({
			moves: z.array(uciMove).max(64),
			peakWin: z.number().min(0).max(100),
		})
		.optional(),
	combo: z
		.strictObject({
			asked: z.union([z.literal(2), z.literal(3)]),
			slipAt: z.union([z.literal(2), z.literal(3)]).nullable(),
			slip: z.enum(["wrong", "hint", "shown", "clock"]).nullable(),
			offLine: z.boolean(),
		})
		.optional(),
}) satisfies z.ZodType<AnswerPayload>;

/** An Answer for a Drill the Player cannot have; nothing is stored. */
export class AnswerRefused extends Error {
	constructor(drillId: string, reason: string) {
		super(`answer to ${drillId} refused: ${reason}`);
		this.name = "AnswerRefused";
	}
}

export interface AnswerEntry {
	/** A uuid made on the device. */
	id: string;
	madeAt: Date;
	deviceId: string;
	payload: unknown;
}

/**
 * Append one Answer. The payload must parse and name a Drill of the Player:
 * a ready Mistake of a Game they link on that colour, or an existing puzzle,
 * whose drill row the first Answer creates, or an Opening Drill whose row
 * the Repertoire made, retired or not. Returns whether the Answer is new; a resent id stores
 * nothing and changes nothing.
 */
export async function appendAnswer(
	db: Db | Tx,
	playerId: string,
	entry: AnswerEntry,
): Promise<{ stored: boolean }> {
	const payload = answerPayloadSchema.parse(entry.payload);
	const source = parseDrillId(payload.drillId);
	if (!source) throw new AnswerRefused(payload.drillId, "not a Drill id");

	return db.transaction(async (tx) => {
		let puzzleDrill: { puzzleId: string; themes: string[] } | null = null;
		switch (source.kind) {
			case "mistake": {
				const [own] = await tx
					.select({ ply: mistake.ply })
					.from(mistake)
					.innerJoin(
						playerGame,
						and(
							eq(playerGame.playerId, playerId),
							eq(playerGame.gameId, mistake.gameId),
							eq(playerGame.colour, mistake.colour),
						),
					)
					.where(
						and(
							eq(mistake.gameId, source.gameId),
							eq(mistake.ply, source.ply),
							eq(mistake.ready, true),
						),
					);
				if (!own)
					throw new AnswerRefused(
						payload.drillId,
						"not a Mistake Drill of the Player",
					);
				break;
			}
			case "puzzle": {
				const [found] = await tx
					.select({ id: puzzle.id, themes: puzzle.themes })
					.from(puzzle)
					.where(eq(puzzle.id, source.puzzleId));
				if (!found) throw new AnswerRefused(payload.drillId, "no such puzzle");
				puzzleDrill = { puzzleId: found.id, themes: found.themes };
				break;
			}
			case "opening": {
				// Retired or not: an Answer made offline to a Drill that left the
				// Repertoire since keeps its Answer (`answer.immutable`).
				const [own] = await tx
					.select({ id: drill.id })
					.from(drill)
					.where(
						and(
							eq(drill.playerId, playerId),
							eq(drill.id, payload.drillId),
							eq(drill.kind, "opening"),
						),
					);
				if (!own)
					throw new AnswerRefused(
						payload.drillId,
						"not an Opening Drill of the Player",
					);
				break;
			}
		}

		const inserted = await tx
			.insert(logEntry)
			.values({
				id: entry.id,
				playerId,
				kind: "answer",
				madeAt: entry.madeAt,
				deviceId: entry.deviceId,
				payload,
			})
			.onConflictDoNothing({ target: logEntry.id })
			.returning({ id: logEntry.id });
		if (inserted.length === 0) return { stored: false };

		if (puzzleDrill)
			await tx
				.insert(drill)
				.values({
					playerId,
					id: payload.drillId,
					kind: "puzzle",
					source: { kind: "puzzle", puzzleId: puzzleDrill.puzzleId },
					area: null,
					phase: puzzlePhase(puzzleDrill.themes),
					addedAt: entry.madeAt,
				})
				.onConflictDoNothing({ target: [drill.playerId, drill.id] });
		await realtime.publishInTx(tx, playerId, {
			type: "invalidate",
			keys: [queryKeys.training],
			source: null,
		});
		return { stored: true };
	});
}
