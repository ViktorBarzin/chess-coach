/**
 * The Player's Drills on the server (plan 002, "Drill identity"): drill rows
 * from ready Mistakes and from first puzzle Answers, and the TrainingView the
 * device builds today's Session from.
 *
 * A Mistake Drill trains only while its Game belongs to the Player's active
 * Linked Account: a Set Aside account's Drills drop out at read time and come
 * back with their Answers when the Player links it again (`link.switch-back`).
 * Nothing here stores a next date; it follows from the Answers.
 */
import {
	and,
	arrayOverlaps,
	asc,
	desc,
	eq,
	gte,
	inArray,
	isNull,
	lte,
	notExists,
	sql,
} from "drizzle-orm";

import { puzzleRating } from "#/domain/puzzle-rating";
import { CANDIDATE_THEMES } from "#/domain/puzzle-themes";
import { localDay } from "#/domain/session";
import {
	type AnswerFact,
	type AnswerPayload,
	type DrillId,
	type DrillInfo,
	PUZZLE_RATING_BAND,
	type PuzzleInfo,
} from "#/domain/training-types";
import { CANDIDATES } from "#/domain/types";
import { queryKeys } from "#/lib/query-keys";
import type { MistakeDrillView, TrainingView } from "#/lib/views";
import { thresholds } from "#/server/app-settings.server";
import {
	analysis,
	drill,
	game,
	linkedAccount,
	logEntry,
	mistake,
	moveEval,
	playerGame,
	positionEval,
	puzzle,
} from "#/server/db/schema.server";
import type { Db, Tx } from "#/server/db.server";
import { focusView } from "#/server/focus.server";
import { currentSettings } from "#/server/log.server";
import { realtime } from "#/server/realtime.server";

/** Unseen puzzles near the rating sent per Weakness Area theme set. */
export const POOL_PER_CANDIDATE = 40;
/** Unseen puzzles near the rating sent with any theme, for mixed Sessions. */
export const POOL_ANY_THEME = 80;
/** `puzzle.player-rating` looks at this many newest Games. */
const RATING_GAMES = 100;

/**
 * Add a Mistake Drill for every ready Mistake of `gameId`, for every Player
 * who links the Game on the Mistake's colour (`drill.from-mistake`). Runs in
 * derive's transaction; a Drill that exists already is left as it is.
 * Returns the Players who got a new Drill.
 */
export async function addMistakeDrills(
	tx: Db | Tx,
	gameId: string,
	now: Date,
): Promise<string[]> {
	const rows = (await tx.execute(sql`
		insert into drill (player_id, id, kind, source, area, phase, added_at)
		select pg.player_id, 'm:' || m.game_id || ':' || m.ply, 'mistake',
			jsonb_build_object('kind', 'mistake', 'gameId', m.game_id, 'ply', m.ply::int),
			m.area, m.phase, ${now.toISOString()}::timestamptz
		from mistake m
		join player_game pg on pg.game_id = m.game_id and pg.colour = m.colour
		where m.game_id = ${gameId} and m.ready
		on conflict (player_id, id) do nothing
		returning player_id
	`)) as unknown as { player_id: string }[];
	return [...new Set(rows.map((r) => r.player_id))];
}

/**
 * Retire the Mistake Drills whose Game is gone, so the device mirror (004)
 * drops them; their Answers stay. Bumps `seq`, the change counter 004 syncs
 * by. Meant for the `cleanup` job after it deletes Games.
 */
export async function retireGoneDrills(db: Db, now: Date): Promise<number> {
	return db.transaction(async (tx) => {
		const rows = (await tx.execute(sql`
			update drill d set retired_at = ${now.toISOString()}::timestamptz,
				seq = nextval(pg_get_serial_sequence('drill', 'seq'))
			where d.kind = 'mistake' and d.retired_at is null
				and not exists (select 1 from game g where g.id = d.source->>'gameId')
			returning d.player_id
		`)) as unknown as { player_id: string }[];
		for (const playerId of new Set(rows.map((r) => r.player_id)))
			await realtime.publishInTx(tx, playerId, {
				type: "invalidate",
				keys: [queryKeys.training],
				source: null,
			});
		return rows.length;
	});
}

interface MistakeDrillRow {
	info: DrillInfo;
	view: MistakeDrillView;
}

/**
 * The Player's live Mistake Drills (ready Mistake, Game of the active
 * account on the Mistake's colour, not retired), newest Game first, with
 * their boards. `ids` limits them to those Drills.
 */
async function mistakeDrills(
	db: Db | Tx,
	playerId: string,
	ids?: readonly DrillId[],
): Promise<MistakeDrillRow[]> {
	if (ids?.length === 0) return [];
	const rows = await db
		.select({
			id: drill.id,
			addedAt: drill.addedAt,
			m: mistake,
			url: game.url,
			endTime: game.endTime,
			pv: positionEval.pv,
		})
		.from(drill)
		.innerJoin(
			mistake,
			and(
				sql`${mistake.gameId} = ${drill.source}->>'gameId'`,
				sql`${mistake.ply} = (${drill.source}->>'ply')::int`,
				eq(mistake.ready, true),
			),
		)
		.innerJoin(
			playerGame,
			and(
				eq(playerGame.playerId, drill.playerId),
				eq(playerGame.gameId, mistake.gameId),
				eq(playerGame.colour, mistake.colour),
			),
		)
		.innerJoin(
			linkedAccount,
			and(
				eq(linkedAccount.playerId, playerGame.playerId),
				eq(linkedAccount.username, playerGame.username),
				eq(linkedAccount.active, true),
			),
		)
		.innerJoin(game, eq(game.id, mistake.gameId))
		.leftJoin(
			positionEval,
			and(
				eq(positionEval.gameId, mistake.gameId),
				eq(positionEval.ply, mistake.ply),
			),
		)
		.where(
			and(
				eq(drill.playerId, playerId),
				eq(drill.kind, "mistake"),
				isNull(drill.retiredAt),
				ids ? inArray(drill.id, [...ids]) : undefined,
			),
		)
		.orderBy(desc(game.endTime), asc(drill.id));
	if (rows.length === 0) return [];

	const evals = await db
		.select({
			gameId: moveEval.gameId,
			ply: moveEval.ply,
			uci: moveEval.uci,
			cp: moveEval.cp,
			mate: moveEval.mate,
		})
		.from(moveEval)
		.where(inArray(moveEval.gameId, [...new Set(rows.map((r) => r.m.gameId))]))
		.orderBy(asc(moveEval.uci));
	const byPosition = new Map<string, MistakeDrillView["moveEvals"]>();
	for (const e of evals) {
		const key = `${e.gameId}:${e.ply}`;
		const list = byPosition.get(key) ?? [];
		list.push({ uci: e.uci, cp: e.cp, mate: e.mate });
		byPosition.set(key, list);
	}

	return rows.map(({ id, addedAt, m, url, endTime, pv }) => ({
		info: {
			id,
			kind: "mistake",
			area: m.area,
			phase: m.phase,
			addedAt: addedAt.toISOString(),
			gameEndTime: endTime.toISOString(),
		},
		view: {
			id,
			gameId: m.gameId,
			ply: m.ply,
			url,
			endTime: endTime.toISOString(),
			colour: m.colour,
			fen: m.fen,
			played: m.played,
			best: m.best,
			pv: pv && pv.length > 0 ? pv : [m.best],
			moveEvals: byPosition.get(`${m.gameId}:${m.ply}`) ?? [],
			winBefore: m.winBefore,
			phase: m.phase,
			area: m.area,
			tags: m.tags,
		},
	}));
}

/** The boards of the Player's live Mistake Drills among `ids` (`drill.mistake-board`). */
export async function mistakeDrillViews(
	db: Db | Tx,
	playerId: string,
	ids: readonly DrillId[],
): Promise<MistakeDrillView[]> {
	return (await mistakeDrills(db, playerId, ids)).map((r) => r.view);
}

function puzzleInfo(p: {
	id: string;
	fen: string;
	moves: string[];
	rating: number;
	themes: string[];
}): PuzzleInfo {
	return {
		id: p.id,
		fen: p.fen,
		moves: p.moves,
		rating: p.rating,
		themes: p.themes,
	};
}

const puzzleColumns = {
	id: puzzle.id,
	fen: puzzle.fen,
	moves: puzzle.moves,
	rating: puzzle.rating,
	themes: puzzle.themes,
};

/**
 * Puzzles a Session may add as new: not seen by the Player, rated within
 * the band of `rating` (`puzzle.match`), POOL_PER_CANDIDATE per Weakness
 * Area theme set and POOL_ANY_THEME of any theme (`firstrun.puzzle-session`,
 * `session.no-focus-fill`). The device picks among them with pickPuzzles.
 */
async function puzzlePool(
	db: Db | Tx,
	playerId: string,
	rating: number,
): Promise<PuzzleInfo[]> {
	const unseen = notExists(
		db
			.select({ one: sql`1` })
			.from(drill)
			.where(
				and(
					eq(drill.playerId, playerId),
					sql`${drill.id} = 'p:' || ${puzzle.id}`,
				),
			),
	);
	const near = and(
		gte(puzzle.rating, rating - PUZZLE_RATING_BAND),
		lte(puzzle.rating, rating + PUZZLE_RATING_BAND),
		unseen,
	);
	const sets = [
		...CANDIDATES.map((c) => CANDIDATE_THEMES[c]).filter((t) => t.length > 0),
	];
	const groups = await Promise.all([
		...sets.map((themes) =>
			db
				.select(puzzleColumns)
				.from(puzzle)
				.where(and(near, arrayOverlaps(puzzle.themes, [...themes])))
				.orderBy(asc(puzzle.id))
				.limit(POOL_PER_CANDIDATE),
		),
		db
			.select(puzzleColumns)
			.from(puzzle)
			.where(near)
			.orderBy(asc(puzzle.id))
			.limit(POOL_ANY_THEME),
	]);
	const pool = new Map<string, PuzzleInfo>();
	for (const p of groups.flat()) pool.set(p.id, puzzleInfo(p));
	return [...pool.values()];
}

/** `puzzle.player-rating` over the newest Games of the active account. */
async function playerRating(db: Db | Tx, playerId: string): Promise<number> {
	const games = await db
		.select({
			timeClass: game.timeClass,
			endTime: game.endTime,
			rating: sql<number>`case when ${playerGame.colour} = 'white' then ${game.whiteRating} else ${game.blackRating} end`,
		})
		.from(playerGame)
		.innerJoin(
			linkedAccount,
			and(
				eq(linkedAccount.playerId, playerGame.playerId),
				eq(linkedAccount.username, playerGame.username),
				eq(linkedAccount.active, true),
			),
		)
		.innerJoin(game, eq(game.id, playerGame.gameId))
		.where(eq(playerGame.playerId, playerId))
		.orderBy(desc(game.endTime), desc(game.id))
		.limit(RATING_GAMES);
	return puzzleRating(
		games.map((g) => ({
			timeClass: g.timeClass,
			endTime: g.endTime.toISOString(),
			rating: Number(g.rating),
		})),
	);
}

/** Whether a Game of the active account is Analysed (ends `firstrun.puzzle-session`). */
async function hasAnalysedGame(db: Db | Tx, playerId: string) {
	const [row] = await db
		.select({ gameId: playerGame.gameId })
		.from(playerGame)
		.innerJoin(
			linkedAccount,
			and(
				eq(linkedAccount.playerId, playerGame.playerId),
				eq(linkedAccount.username, playerGame.username),
				eq(linkedAccount.active, true),
			),
		)
		.innerJoin(
			analysis,
			and(
				eq(analysis.gameId, playerGame.gameId),
				eq(analysis.state, "done"),
				sql`${analysis.derivedAt} is not null`,
			),
		)
		.where(eq(playerGame.playerId, playerId))
		.limit(1);
	return row !== undefined;
}

/**
 * Everything the device needs to build and play today's Session: the
 * Player's live Drills with their Answers and boards, the puzzles it may add,
 * the Focus, the new limit and the rating.
 */
export async function trainingView(
	db: Db | Tx,
	playerId: string,
	now: Date,
): Promise<TrainingView> {
	const settings = await currentSettings(db, playerId);
	const [focus, used, rating, analysed, mistakes, others] = await Promise.all([
		focusView(db, playerId, now),
		thresholds(db),
		playerRating(db, playerId),
		hasAnalysedGame(db, playerId),
		mistakeDrills(db, playerId),
		db
			.select({
				id: drill.id,
				kind: drill.kind,
				phase: drill.phase,
				addedAt: drill.addedAt,
				puzzle: puzzleColumns,
			})
			.from(drill)
			.leftJoin(puzzle, sql`${puzzle.id} = ${drill.source}->>'puzzleId'`)
			.where(
				and(
					eq(drill.playerId, playerId),
					inArray(drill.kind, ["puzzle", "opening"]),
					isNull(drill.retiredAt),
				),
			)
			.orderBy(asc(drill.addedAt), asc(drill.id)),
	]);

	// Puzzle Drills need their puzzle; Opening Drills (003) need nothing here
	// and enter the Session like any Drill (`session.includes-openings`).
	const live = others.filter((d) => d.kind === "opening" || d.puzzle !== null);
	const drills: DrillInfo[] = [
		...mistakes.map((m) => m.info),
		...live.map(
			(d): DrillInfo => ({
				id: d.id,
				kind: d.kind,
				area: null,
				phase: d.phase,
				addedAt: d.addedAt.toISOString(),
				gameEndTime: null,
			}),
		),
	];
	const ids = new Set(drills.map((d) => d.id));

	const answerRows = await db
		.select({
			id: logEntry.id,
			madeAt: logEntry.madeAt,
			payload: logEntry.payload,
		})
		.from(logEntry)
		.where(and(eq(logEntry.playerId, playerId), eq(logEntry.kind, "answer")))
		.orderBy(asc(logEntry.madeAt), asc(logEntry.id));
	const answers: AnswerFact[] = [];
	for (const row of answerRows) {
		const p = row.payload as AnswerPayload;
		if (!ids.has(p.drillId)) continue;
		answers.push({
			id: row.id,
			drillId: p.drillId,
			madeAt: row.madeAt.toISOString(),
			grade: p.grade,
			ms: p.ms,
		});
	}

	const puzzles = new Map<string, PuzzleInfo>();
	for (const d of live)
		if (d.puzzle) puzzles.set(d.puzzle.id, puzzleInfo(d.puzzle));
	for (const p of await puzzlePool(db, playerId, rating))
		if (!puzzles.has(p.id)) puzzles.set(p.id, p);

	return {
		day: localDay(now, settings.timeZone).date,
		timeZone: settings.timeZone,
		focus: focus.effective,
		newLimit: settings.newLimit,
		rating,
		winningLine: used.winningLine,
		drills,
		answers,
		mistakes: mistakes.map((m) => m.view),
		puzzles: [...puzzles.values()],
		firstRun: !analysed,
	};
}
