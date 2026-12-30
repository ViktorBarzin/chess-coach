/**
 * The device's views (spec 004 `offline.full-training`): pure functions over
 * the replica that return the same src/lib/views.ts types the server
 * functions return, so the pages read either source unchanged. Each mirrors
 * one server reader and states which; parity.server.test.ts holds them equal
 * on the same data. The domain rules come from src/domain, never a copy.
 */
import { puzzleRating } from "#/domain/puzzle-rating";
import { bandFor } from "#/domain/repertoire-build";
import { effectiveTrees, openingDrills } from "#/domain/repertoire-edits";
import type {
	RepertoireData,
	RepertoireEditEntry,
	RepertoireEditPayload,
} from "#/domain/repertoire-types";
import { outcome } from "#/domain/result";
import { localDay } from "#/domain/session";
import {
	type AnswerFact,
	type AnswerPayload,
	type DrillId,
	type DrillInfo,
	NEW_LIMIT_DEFAULT,
	OPENING_SECONDS_PER_MOVE,
	type PuzzleInfo,
} from "#/domain/training-types";
import {
	type AreaCosts,
	CANDIDATES,
	type Candidate,
	type Colour,
	type CostInput,
	type GameFlag,
	type Outcome,
	type Phase,
	type Thresholds,
	type TimeClass,
} from "#/domain/types";
import { areaCosts, FOCUS_MIN_GAMES } from "#/domain/weakness";
import { weekStart } from "#/domain/week";
import type {
	DeviceMeta,
	DrillRow,
	GameBundle,
	LinkedAccountWire,
	MistakeWire,
	RepertoireBaseWire,
	SettingPayload,
	StoredLogEntry,
	WeaknessWeekWire,
} from "#/lib/sync-types";
import type {
	FocusView,
	MeView,
	MistakeDrillView,
	MistakeView,
	ProgressView,
	RepertoireView,
	SettingsView,
	TrainingView,
	WeaknessView,
} from "#/lib/views";

/** Everything the device holds for one Player, read in one transaction. */
export interface ReplicaSnapshot {
	playerId: string;
	meta: DeviceMeta;
	drills: DrillRow[];
	games: GameBundle[];
	/** `seq` is the row's server change number, which the base tree carries. */
	bases: (RepertoireBaseWire & { seq: number })[];
	weeks: WeaknessWeekWire[];
	accounts: LinkedAccountWire[];
	/** `app_setting` by key. */
	appSettings: Record<string, unknown>;
	log: StoredLogEntry[];
	reserve: (PuzzleInfo & { candidate: Candidate })[];
	/** Candidates whose puzzle pool ran out at the current rating. */
	reserveExhausted: Candidate[];
}

/** The cost window: the last this many Analysed Games (weakness.server.ts). */
const WINDOW_GAMES = 100;
/** `puzzle.player-rating` reads this many newest Games (drills.server.ts). */
const RATING_GAMES = 100;
const TIME_CLASSES: readonly TimeClass[] = ["blitz", "rapid"];

const ms = (iso: string) => Date.parse(iso);
/** The server's ISO form; `later` in repertoire-edits compares strings. */
const iso = (at: string) => new Date(at).toISOString();
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** `(madeAt, id)`, the one log order (`replay.same-everywhere`). */
function logOrder(
	a: { madeAt: string; id: string },
	b: { madeAt: string; id: string },
): number {
	return ms(a.madeAt) - ms(b.madeAt) || byText(a.id, b.id);
}

/** Entries that count: the server refused a rejected one, so it never will. */
function entriesOf<P>(log: readonly StoredLogEntry[], kind: string) {
	return log
		.filter((e) => e.kind === kind && e.state !== "rejected")
		.sort(logOrder) as (StoredLogEntry & { payload: P })[];
}

/** The latest entry per key by `(madeAt, id)`, as `currentSettings` (log.server.ts). */
export function settingsOf(log: readonly StoredLogEntry[]): SettingsView {
	const latest = new Map<string, unknown>();
	for (const e of entriesOf<SettingPayload>(log, "setting"))
		latest.set(e.payload.key, e.payload.value);
	return {
		timeZone: (latest.get("time_zone") as string | undefined) ?? "UTC",
		focusOverride: (latest.get("focus_override") as Candidate | null) ?? null,
		targetRating: {
			blitz: (latest.get("target_rating.blitz") as number | null) ?? null,
			rapid: (latest.get("target_rating.rapid") as number | null) ?? null,
		},
		newLimit:
			(latest.get("new_limit") as number | undefined) ?? NEW_LIMIT_DEFAULT,
		reminderTime: (latest.get("reminder_time") as string | null) ?? null,
		gameNotifications: latest.get("game_notifications") !== "off",
	};
}

/** The tunables of `thresholds` (app-settings.server.ts); the first pull brings them. */
function thresholdsOf(s: ReplicaSnapshot): Thresholds {
	const get = (key: string) => {
		if (!(key in s.appSettings))
			throw new Error(`the replica has no app_setting ${key} yet`);
		return s.appSettings[key];
	};
	return {
		rushedS: get("weakness.rushed_s") as Thresholds["rushedS"],
		timeTroubleShare: get("weakness.time_trouble_share") as number,
		winningLine: get("weakness.winning_line") as number,
	};
}

function activeAccount(s: ReplicaSnapshot): LinkedAccountWire | undefined {
	return s.accounts.find((a) => a.active);
}

/** The Games of the active Linked Account; a Set Aside account's drop out. */
function activeGames(s: ReplicaSnapshot): GameBundle[] {
	const active = activeAccount(s);
	return active ? s.games.filter((g) => g.username === active.username) : [];
}

/** Newest first, then by id, descending, as the server orders Games. */
function newestFirst(a: GameBundle, b: GameBundle): number {
	return ms(b.game.endTime) - ms(a.game.endTime) || byText(b.gameId, a.gameId);
}

function ratingOf(g: GameBundle): number {
	return g.colour === "white" ? g.game.whiteRating : g.game.blackRating;
}

/** `ratingGames` (drills.server.ts). */
function ratingGames(s: ReplicaSnapshot) {
	return activeGames(s)
		.sort(newestFirst)
		.slice(0, RATING_GAMES)
		.map((g) => ({
			timeClass: g.game.timeClass,
			endTime: iso(g.game.endTime),
			rating: ratingOf(g),
		}));
}

/** `puzzle.player-rating`. */
export function puzzleRatingOf(s: ReplicaSnapshot): number {
	return puzzleRating(ratingGames(s));
}

function isDerived(g: GameBundle): boolean {
	return g.analysis?.state === "done" && g.analysis.derivedAt !== null;
}

/**
 * `analysedGames` (weakness.server.ts): the last `limit` derived Games of
 * the active account with a flag that ended before `before`, newest first.
 */
function analysedWindow(
	s: ReplicaSnapshot,
	before: number,
	limit = WINDOW_GAMES,
): CostInput & { bundles: GameBundle[] } {
	const bundles = activeGames(s)
		.filter(
			(g) => isDerived(g) && g.flag !== null && ms(g.game.endTime) < before,
		)
		.sort(newestFirst)
		.slice(0, limit);
	return {
		bundles,
		games: bundles.map((g) => ({
			gameId: g.gameId,
			flag: { colour: g.colour, ...(g.flag as Omit<GameFlag, "colour">) },
		})),
		mistakes: bundles.flatMap((g) =>
			g.mistakes.map((m) => ({ gameId: g.gameId, loss: m.loss, area: m.area })),
		),
	};
}

/** `meView` (player.server.ts). */
export function meViewOf(s: ReplicaSnapshot): MeView {
	const accounts = [...s.accounts].sort(
		(a, b) => ms(a.linkedAt) - ms(b.linkedAt),
	);
	const active = accounts.find((a) => a.active);
	return {
		playerId: s.playerId,
		account: active
			? {
					username: active.username,
					linkedAt: active.linkedAt,
					lastCheckAt: active.lastCheckAt,
					backfillState: active.backfillState,
				}
			: null,
		setAside: accounts
			.filter((a) => !a.active)
			.map((a) => ({
				username: a.username,
				setAsideAt: a.setAsideAt ?? a.linkedAt,
			})),
		settings: settingsOf(s.log),
	};
}

/**
 * `weaknessView` (weakness.server.ts). The server's window is "as of now",
 * so `now` only matters for a Game that ends in the future.
 */
export function weaknessViewOf(s: ReplicaSnapshot, now?: Date): WeaknessView {
	const window = analysedWindow(s, now?.getTime() ?? Number.POSITIVE_INFINITY);
	const costs = areaCosts(window);
	const counts = new Map<Candidate, number>();
	for (const m of window.mistakes)
		counts.set(m.area, (counts.get(m.area) ?? 0) + 1);
	return {
		games: window.games.length,
		thresholds: thresholdsOf(s),
		areas: CANDIDATES.map((candidate) => ({
			candidate,
			cost: costs[candidate],
			mistakes: counts.get(candidate) ?? 0,
		})),
	};
}

/** `mistakesForArea` (weakness.server.ts): costliest first. */
export function mistakesOf(
	s: ReplicaSnapshot,
	area: Candidate,
	limit = 50,
): MistakeView[] {
	const rows: { g: GameBundle; m: MistakeWire }[] = [];
	for (const g of analysedWindow(s, Number.POSITIVE_INFINITY).bundles)
		for (const m of g.mistakes) if (m.area === area) rows.push({ g, m });
	return rows
		.sort(
			(a, b) =>
				b.m.loss - a.m.loss ||
				ms(b.g.game.endTime) - ms(a.g.game.endTime) ||
				a.m.ply - b.m.ply,
		)
		.slice(0, limit)
		.map(({ g, m }) => ({
			gameId: g.gameId,
			ply: m.ply,
			url: g.game.url,
			endTime: iso(g.game.endTime),
			colour: g.colour,
			fen: m.fen,
			played: m.played,
			best: m.best,
			pv: m.pv,
			winBefore: m.winBefore,
			winAfter: m.winAfter,
			loss: m.loss,
			phase: m.phase,
			tags: m.tags,
			area: m.area,
			clockLeftCs: m.clockLeftCs,
			spentCs: m.spentCs,
			ready: m.ready,
		}));
}

/** `focusView` (focus.server.ts). */
export function focusViewOf(s: ReplicaSnapshot, now: Date): FocusView {
	const settings = settingsOf(s.log);
	const today = weekStart(now, settings.timeZone);
	// The latest stored week up to this one: the job may not have run yet.
	let latest: string | null = null;
	for (const w of s.weeks)
		if (w.weekStart <= today.date && (latest === null || w.weekStart > latest))
			latest = w.weekStart;
	const rows = s.weeks.filter((w) => w.weekStart === latest);
	const auto = rows.find((r) => r.picked)?.candidate ?? null;
	const order = (c: Candidate) => CANDIDATES.indexOf(c);
	const costs = rows
		.map((r) => ({ candidate: r.candidate, cost: r.cost }))
		.sort((a, b) => b.cost - a.cost || order(a.candidate) - order(b.candidate));
	const games = analysedWindow(s, now.getTime()).games.length;
	const override = settings.focusOverride;
	return {
		state: auto ? "picked" : "too_few",
		weekStart: latest,
		costs,
		auto,
		override,
		effective: override ?? auto,
		games,
		needed: Math.max(0, FOCUS_MIN_GAMES - games),
	};
}

/** `progressView` (progress.server.ts). */
export function progressViewOf(s: ReplicaSnapshot): ProgressView {
	const games = activeGames(s).sort(
		(a, b) =>
			ms(a.game.endTime) - ms(b.game.endTime) || byText(a.gameId, b.gameId),
	);
	const areaWeeks: ProgressView["areaWeeks"] = [];
	for (const row of [...s.weeks].sort((a, b) =>
		byText(a.weekStart, b.weekStart),
	)) {
		let week = areaWeeks.at(-1);
		if (week?.weekStart !== row.weekStart) {
			week = {
				weekStart: row.weekStart,
				games: row.games,
				costs: {} as AreaCosts,
			};
			areaWeeks.push(week);
		}
		week.costs[row.candidate] = row.cost;
	}
	return {
		ratings: TIME_CLASSES.map((timeClass) => ({
			timeClass,
			points: games
				.filter((g) => g.game.timeClass === timeClass)
				.map((g) => ({
					at: iso(g.game.endTime),
					rating: ratingOf(g),
					gameId: g.gameId,
				})),
		})),
		areaWeeks,
		targets: settingsOf(s.log).targetRating,
	};
}

/** `repertoireData` (repertoire.server.ts): White first, edits in log order. */
function repertoireDataOf(s: ReplicaSnapshot): RepertoireData {
	return {
		bases: [...s.bases]
			.sort((a, b) =>
				a.colour === b.colour ? 0 : a.colour === "white" ? -1 : 1,
			)
			.map((b) => ({ ...b.tree, builtAt: iso(b.builtAt), seq: b.seq })),
		edits: entriesOf<RepertoireEditPayload>(s.log, "repertoire_edit").map(
			(e): RepertoireEditEntry => ({
				id: e.id,
				madeAt: iso(e.madeAt),
				payload: e.payload,
			}),
		),
	};
}

/** `repertoireView` (repertoire.server.ts). */
export function repertoireViewOf(s: ReplicaSnapshot): RepertoireView {
	const games = ratingGames(s);
	return {
		data: repertoireDataOf(s),
		backfillDone: activeAccount(s)?.backfillState === "done",
		band: games.length === 0 ? null : bandFor(puzzleRating(games)),
	};
}

/**
 * The live Mistake Drills (`mistakeDrillRows`, drills.server.ts): not
 * retired, a ready Mistake of a Game of the active account, newest Game
 * first, then by id.
 */
function liveMistakeDrills(s: ReplicaSnapshot, ids?: ReadonlySet<DrillId>) {
	const games = new Map(activeGames(s).map((g) => [g.gameId, g]));
	const live: { d: DrillRow; g: GameBundle; m: MistakeWire }[] = [];
	for (const d of s.drills) {
		if (d.kind !== "mistake" || d.retiredAt !== null) continue;
		if (d.source.kind !== "mistake" || (ids && !ids.has(d.id))) continue;
		const { gameId, ply } = d.source;
		const g = games.get(gameId);
		const m = g?.mistakes.find((x) => x.ply === ply && x.ready);
		if (g && m) live.push({ d, g, m });
	}
	return live.sort(
		(a, b) =>
			ms(b.g.game.endTime) - ms(a.g.game.endTime) || byText(a.d.id, b.d.id),
	);
}

/** `mistakeDrillViews` (drills.server.ts): the boards of the live Mistake Drills among `ids`. */
export function mistakeDrillViewsOf(
	s: ReplicaSnapshot,
	ids: readonly DrillId[],
): MistakeDrillView[] {
	if (ids.length === 0) return [];
	return liveMistakeDrills(s, new Set(ids)).map(({ d, g, m }) => ({
		id: d.id,
		gameId: g.gameId,
		ply: m.ply,
		url: g.game.url,
		endTime: iso(g.game.endTime),
		colour: g.colour,
		fen: m.fen,
		played: m.played,
		best: m.best,
		pv: m.pv.length > 0 ? m.pv : [m.best],
		moveEvals: m.moveEvals,
		winBefore: m.winBefore,
		phase: m.phase,
		area: m.area,
		tags: m.tags,
		// 004 mirror.combination: the checks as the server's view carries them.
		...(m.combination ? { combination: m.combination } : {}),
	}));
}

function puzzleInfo(p: PuzzleInfo): PuzzleInfo {
	return {
		id: p.id,
		fen: p.fen,
		moves: p.moves,
		rating: p.rating,
		themes: p.themes,
	};
}

/**
 * `trainingView` (drills.server.ts). Answers are every answer entry the
 * device holds, sent or not. The puzzle pool is the reserve in place of the
 * server's query: puzzle Drills' puzzles, then reserve puzzles that were not
 * a Drill before today's start, so a puzzle first answered today keeps its
 * slot.
 */
export function trainingViewOf(s: ReplicaSnapshot, now: Date): TrainingView {
	const settings = settingsOf(s.log);
	const focus = focusViewOf(s, now);
	const repertoire = repertoireDataOf(s);

	const mistakes = liveMistakeDrills(s).map(
		({ d, g, m }): DrillInfo => ({
			id: d.id,
			kind: "mistake",
			area: m.area,
			phase: m.phase,
			addedAt: iso(d.addedAt),
			gameEndTime: iso(g.game.endTime),
		}),
	);
	const live = s.drills
		.filter(
			(d) =>
				d.retiredAt === null &&
				(d.kind === "opening" || (d.kind === "puzzle" && d.puzzle !== null)),
		)
		.sort((a, b) => ms(a.addedAt) - ms(b.addedAt) || byText(a.id, b.id));
	const reached = new Map<DrillId, number>();
	for (const tree of effectiveTrees(repertoire))
		for (const o of openingDrills(tree)) reached.set(o.id, o.reached);
	const drills: DrillInfo[] = [
		...mistakes,
		...live.map((d): DrillInfo => {
			const info: DrillInfo = {
				id: d.id,
				kind: d.kind,
				area: null,
				phase: d.phase,
				addedAt: iso(d.addedAt),
				gameEndTime: null,
			};
			if (d.kind !== "opening") return info;
			const r = reached.get(d.id);
			return {
				...info,
				costSeconds: OPENING_SECONDS_PER_MOVE,
				...(r === undefined ? {} : { reached: r }),
			};
		}),
	];
	const ids = new Set(drills.map((d) => d.id));

	const answers: AnswerFact[] = [];
	for (const e of entriesOf<AnswerPayload>(s.log, "answer")) {
		if (!ids.has(e.payload.drillId)) continue;
		answers.push({
			id: e.id,
			drillId: e.payload.drillId,
			madeAt: iso(e.madeAt),
			grade: e.payload.grade,
			ms: e.payload.ms,
		});
	}

	const day = localDay(now, settings.timeZone);
	const puzzles = new Map<string, PuzzleInfo>();
	for (const d of live)
		if (d.puzzle) puzzles.set(d.puzzle.id, puzzleInfo(d.puzzle));
	const drillAdded = new Map(s.drills.map((d) => [d.id, ms(d.addedAt)]));
	for (const p of s.reserve) {
		const added = drillAdded.get(`p:${p.id}`);
		if (added !== undefined && added < day.start.getTime()) continue;
		if (!puzzles.has(p.id)) puzzles.set(p.id, puzzleInfo(p));
	}

	return {
		day: day.date,
		timeZone: settings.timeZone,
		focus: focus.effective,
		newLimit: settings.newLimit,
		rating: puzzleRatingOf(s),
		winningLine: thresholdsOf(s).winningLine,
		drills,
		answers,
		puzzles: [...puzzles.values()],
		firstRun: !activeGames(s).some(isDerived),
		repertoire,
	};
}

/**
 * A Game's state in the list (005 `list.row`, data-model "States of a
 * Game"): Analysing covers a finished search whose Mistakes are not derived
 * yet, so Analysed always comes with its Mistakes.
 */
export type GameState = "waiting" | "analysing" | "analysed" | "failed";

/** One row of the Game list (005 `list.row`). No server reader mirrors it. */
export interface GameRowView {
	gameId: string;
	/** The other side's chess.com username. */
	opponent: string;
	opponentRating: number;
	colour: Colour;
	/** The Player's side, as chess.com ended the Game. */
	result: Outcome;
	timeClass: TimeClass;
	timeControl: string;
	endTime: string;
	state: GameState;
	/** The Player's Mistakes; 0 until the Game is Analysed. */
	mistakes: number;
}

function gameStateOf(g: GameBundle): GameState {
	const a = g.analysis;
	if (a === null || a.state === "queued") return "waiting";
	if (a.state === "failed") return "failed";
	return isDerived(g) ? "analysed" : "analysing";
}

function gameRowOf(g: GameBundle): GameRowView {
	const white = g.colour === "white";
	const state = gameStateOf(g);
	return {
		gameId: g.gameId,
		opponent: white ? g.game.black : g.game.white,
		opponentRating: white ? g.game.blackRating : g.game.whiteRating,
		colour: g.colour,
		result: outcome(white ? g.game.whiteResult : g.game.blackResult),
		timeClass: g.game.timeClass,
		timeControl: g.game.timeControl,
		endTime: iso(g.game.endTime),
		state,
		mistakes: state === "analysed" ? g.mistakes.length : 0,
	};
}

/**
 * The Game list (005 `list.recent`): the Games of the active Linked
 * Account, newest first, the first `limit` of them, and how many there are.
 */
export function gameListOf(
	s: ReplicaSnapshot,
	limit: number,
): { rows: GameRowView[]; total: number } {
	const games = activeGames(s).sort(newestFirst);
	return { rows: games.slice(0, limit).map(gameRowOf), total: games.length };
}

/** One Mistake of a Game Report (005 `report.mistakes`). */
export interface GameReportMistake {
	/** The position is the one after `moves[0..ply)`; `played` is `moves[ply]`. */
	ply: number;
	fen: string;
	played: string;
	best: string;
	pv: string[];
	winBefore: number;
	winAfter: number;
	loss: number;
	area: Candidate;
	phase: Phase;
	/** Its Mistake Drill is ready (002 `drill.ready`). */
	ready: boolean;
}

/** What one Game teaches the Player (005 Game Report), built on the device. */
export interface GameReportView {
	row: GameRowView;
	/** The Game on chess.com. */
	url: string;
	/** UCI; null in a bundle stored before 005 that the device has not pulled again. */
	moves: string[] | null;
	/** Analysed at the fast budget (`report.quick-note`); false until Analysed. */
	quick: boolean;
	/** In ply order; empty until the Game is Analysed. */
	mistakes: GameReportMistake[];
	/** The live ready Mistake Drills of the Game, in ply order (`train.game`). */
	trainIds: DrillId[];
	/** Mistakes whose Drill is not ready yet (`train.pending-drills`). */
	later: number;
	/** Null until the Game is Analysed (`report.weakness-summary`). */
	weakness: null | {
		/** What this Game cost per area, by the measure the Focus uses. */
		game: AreaCosts;
		/** The per-Game average over the Focus window; null under FOCUS_MIN_GAMES Games. */
		average: AreaCosts | null;
		/** Analysed Games in the window. */
		games: number;
	};
}

/**
 * The Game Report of one Game of the active Linked Account (005 US3), or
 * null when it is not one. Every fact comes from the bundle
 * (`report.from-analysis`).
 */
export function gameReportOf(
	s: ReplicaSnapshot,
	gameId: string,
): GameReportView | null {
	const g = activeGames(s).find((x) => x.gameId === gameId);
	if (!g) return null;
	const row = gameRowOf(g);
	const analysed = row.state === "analysed";
	const mistakes = analysed
		? [...g.mistakes]
				.sort((a, b) => a.ply - b.ply)
				.map(
					(m): GameReportMistake => ({
						ply: m.ply,
						fen: m.fen,
						played: m.played,
						best: m.best,
						pv: m.pv,
						winBefore: m.winBefore,
						winAfter: m.winAfter,
						loss: m.loss,
						area: m.area,
						phase: m.phase,
						ready: m.ready,
					}),
				)
		: [];
	const trainIds = analysed
		? liveMistakeDrills(s)
				.filter((x) => x.g.gameId === gameId)
				.sort((a, b) => a.m.ply - b.m.ply)
				.map((x) => x.d.id)
		: [];
	let weakness: GameReportView["weakness"] = null;
	if (analysed && g.flag !== null) {
		const window = analysedWindow(s, Number.POSITIVE_INFINITY);
		weakness = {
			game: areaCosts({
				games: [{ gameId, flag: { colour: g.colour, ...g.flag } }],
				mistakes: g.mistakes.map((m) => ({
					gameId,
					loss: m.loss,
					area: m.area,
				})),
			}),
			average:
				window.games.length >= FOCUS_MIN_GAMES ? areaCosts(window) : null,
			games: window.games.length,
		};
	}
	return {
		row,
		url: g.game.url,
		moves: g.moves ?? null,
		quick: analysed && g.analysis?.quick === true,
		mistakes,
		trainIds,
		later: mistakes.filter((m) => !m.ready).length,
		weakness,
	};
}

/**
 * "Train this Game" (005 `train.game`): the boards of the Game's live ready
 * Mistake Drills in move order, due or not, and the winning line the
 * Drill player needs. Null when it is not a Game of the active account.
 */
export function gameTrainingOf(
	s: ReplicaSnapshot,
	gameId: string,
): { drills: MistakeDrillView[]; winningLine: number } | null {
	const report = gameReportOf(s, gameId);
	if (!report) return null;
	return {
		// mistakeDrillViewsOf orders by drill id text, which puts ply 12 before ply 5.
		drills: mistakeDrillViewsOf(s, report.trainIds).sort(
			(a, b) => a.ply - b.ply,
		),
		winningLine: thresholdsOf(s).winningLine,
	};
}
