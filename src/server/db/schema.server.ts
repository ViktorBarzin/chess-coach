/**
 * The app's Drizzle schema: the identity tables from @viktorbarzin/auth plus
 * this app's own tables (specs/001-games-and-analysis/data-model.md and
 * specs/002-training/data-model.md and specs/003-repertoire/data-model.md).
 * `bun run db:generate` writes migrations to drizzle/. Migrations are
 * additive (expand, then contract in a later release), so the previous image
 * stays a working rollback. The Python engine worker reads and writes only
 * engine_job, analysis, position_eval, move_eval, combination,
 * combination_step, combination_move_eval and app_setting
 * (contract/README.md). Spec 004 adds the `seq`/`tx` change columns and
 * sync_tombstone (specs/004-offline/data-model.md).
 */
import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	check,
	customType,
	date,
	index,
	integer,
	pgTable,
	primaryKey,
	real,
	smallint,
	text,
	timestamp,
	uniqueIndex,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";

import type {
	Band,
	BaseTree,
	ExplorerAnswer,
	PositionKey,
	RepertoireEditPayload,
} from "#/domain/repertoire-types";
import type {
	AnswerPayload,
	DrillKind,
	DrillSource,
} from "#/domain/training-types";
import type {
	Candidate,
	Colour,
	Outcome,
	Phase,
	Tag,
	Thresholds,
	TimeClass,
} from "#/domain/types";
import type { SettingPayload } from "#/lib/sync-types";

export * from "@viktorbarzin/auth/schema";

const at = (name: string) =>
	timestamp(name, { withTimezone: true, mode: "date" });

/**
 * The change counter the device mirror (spec 004) pulls by. One Postgres
 * sequence, `change_seq`, numbers every synced row; a BEFORE UPDATE trigger
 * (drizzle/0007_offline_sync.sql) takes a fresh value on each update.
 */
const changeSeq = () =>
	bigint("seq", { mode: "number" })
		.notNull()
		.default(sql`nextval('change_seq')`);

/**
 * The transaction that last wrote the row, as a `xid8` string. Pull pages
 * by it so a row committed late under a lower `seq` is not skipped. Set by
 * default on insert and by trigger on update; the app never writes it.
 */
const xid8 = customType<{ data: string; driverData: string }>({
	dataType: () => "xid8",
	toDriver: () => {
		throw new Error("tx is written by Postgres only");
	},
});
const changeTx = () => xid8("tx").notNull().default(sql`pg_current_xact_id()`);

/**
 * A jsonb column that stores the object it is given. drizzle-orm's own jsonb
 * column JSON-encodes the value and bun-sql encodes it again, so the row
 * holds a JSON string (jsonb_typeof = 'string') that `->>` and the Python
 * worker cannot read. bun-sql encodes objects and arrays itself, so this
 * column passes them through. It accepts only objects: bun-sql binds a bare
 * number as an integer, which Postgres refuses for a jsonb column.
 */
const jsonObject = <T extends object>(name: string) =>
	customType<{ data: T; driverData: T }>({ dataType: () => "jsonb" })(name);

/**
 * A jsonb column the app only reads. Its values may be bare numbers, which
 * bun-sql cannot bind as jsonb (see jsonObject), so writes go through SQL in
 * a migration.
 */
const jsonReadOnly = (name: string) =>
	customType<{ data: unknown; driverData: unknown }>({
		dataType: () => "jsonb",
		toDriver: () => {
			throw new Error(`${name} is written by migrations only`);
		},
	})(name);

/** Created at first sign-in; deleting a row cascades to every Player-owned table. */
export const player = pgTable("player", {
	/** The OIDC `sub`. */
	id: varchar("id", { length: 255 }).primaryKey(),
	createdAt: at("created_at").defaultNow().notNull(),
	lastSeenAt: at("last_seen_at").defaultNow().notNull(),
});

export const linkedAccount = pgTable(
	"linked_account",
	{
		playerId: varchar("player_id", { length: 255 })
			.notNull()
			.references(() => player.id, { onDelete: "cascade" }),
		/** The chess.com username, lowercase. */
		username: varchar("username", { length: 64 }).notNull(),
		active: boolean("active").notNull(),
		linkedAt: at("linked_at").defaultNow().notNull(),
		setAsideAt: at("set_aside_at"),
		/** Null until the Backfill knows how many Games it will import. */
		backfillTotal: integer("backfill_total"),
		backfillState: text("backfill_state")
			.$type<"running" | "done">()
			.notNull()
			.default("running"),
		lastCheckAt: at("last_check_at"),
		/** Set by checkNow; the 1-minute cooldown (005 `check.cooldown`). */
		checkRequestedAt: at("check_requested_at"),
		/** When the engine last took a Backfill job of this Player (round-robin). */
		engineTurnAt: at("engine_turn_at"),
		seq: changeSeq(),
		tx: changeTx(),
	},
	(t) => [
		primaryKey({ columns: [t.playerId, t.username] }),
		index("linked_account_player_tx_idx").on(t.playerId, t.tx),
		uniqueIndex("linked_account_one_active_idx")
			.on(t.playerId)
			.where(sql`${t.active}`),
		index("linked_account_username_idx").on(t.username),
		check(
			"linked_account_backfill_state_check",
			sql`${t.backfillState} in ('running', 'done')`,
		),
		check(
			"linked_account_username_lower_check",
			sql`${t.username} = lower(${t.username})`,
		),
	],
);

export const chesscomArchive = pgTable(
	"chesscom_archive",
	{
		username: varchar("username", { length: 64 }).notNull(),
		/** `YYYY/MM`, as chess.com's archive URLs name it. */
		month: text("month").notNull(),
		etag: text("etag"),
		/** A closed month fetched with a 200 after it ended: never fetched again. */
		complete: boolean("complete").notNull().default(false),
		fetchedAt: at("fetched_at").defaultNow().notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.username, t.month] }),
		check(
			"chesscom_archive_month_check",
			sql`${t.month} ~ '^[0-9]{4}/[0-9]{2}$'`,
		),
	],
);

/** The one row of chess.com backoff state (`import.backs-off`). */
export const importStatus = pgTable(
	"import_status",
	{
		id: smallint("id").primaryKey().default(1),
		/** The next chess.com request waits until then; null when not delayed. */
		delayedUntil: at("delayed_until"),
		backoffS: integer("backoff_s").notNull().default(0),
		lastStatus: integer("last_status"),
		updatedAt: at("updated_at").defaultNow().notNull(),
	},
	(t) => [check("import_status_one_row_check", sql`${t.id} = 1`)],
);

export const game = pgTable(
	"game",
	{
		/** chess.com's `uuid`. */
		id: text("id").primaryKey(),
		url: text("url").notNull(),
		/** Lowercase username. */
		white: varchar("white", { length: 64 }).notNull(),
		black: varchar("black", { length: 64 }).notNull(),
		whiteRating: integer("white_rating").notNull(),
		blackRating: integer("black_rating").notNull(),
		timeClass: text("time_class").$type<TimeClass>().notNull(),
		timeControl: text("time_control").notNull(),
		endTime: at("end_time").notNull(),
		whiteResult: text("white_result").notNull(),
		blackResult: text("black_result").notNull(),
		/** UCI moves. */
		moves: text("moves").array().notNull(),
		/** Clock after each move in centiseconds; null when the PGN has none. */
		clocksCs: integer("clocks_cs").array(),
		pgn: text("pgn").notNull(),
	},
	(t) => [
		index("game_white_end_time_idx").on(t.white, t.endTime),
		index("game_black_end_time_idx").on(t.black, t.endTime),
		check("game_time_class_check", sql`${t.timeClass} in ('blitz', 'rapid')`),
	],
);

export const playerGame = pgTable(
	"player_game",
	{
		playerId: varchar("player_id", { length: 255 })
			.notNull()
			.references(() => player.id, { onDelete: "cascade" }),
		gameId: text("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "restrict" }),
		username: varchar("username", { length: 64 }).notNull(),
		colour: text("colour").$type<Colour>().notNull(),
		source: text("source").$type<"backfill" | "new">().notNull(),
		/** Also taken afresh when the Game's Mistakes, flags or Analysis change. */
		seq: changeSeq(),
		tx: changeTx(),
	},
	(t) => [
		primaryKey({ columns: [t.playerId, t.gameId] }),
		index("player_game_player_tx_idx").on(t.playerId, t.tx),
		index("player_game_player_username_idx").on(t.playerId, t.username),
		index("player_game_game_idx").on(t.gameId),
		check("player_game_colour_check", sql`${t.colour} in ('white', 'black')`),
		check("player_game_source_check", sql`${t.source} in ('backfill', 'new')`),
	],
);

export const analysis = pgTable(
	"analysis",
	{
		gameId: text("game_id")
			.primaryKey()
			.references(() => game.id, { onDelete: "cascade" }),
		state: text("state")
			.$type<"queued" | "running" | "done" | "failed">()
			.notNull()
			.default("queued"),
		nodes: integer("nodes"),
		engineVersion: text("engine_version"),
		createdAt: at("created_at").defaultNow().notNull(),
		finishedAt: at("finished_at"),
		/** Null until `derive` has run over the evaluations. */
		derivedAt: at("derived_at"),
		/** Set by the claim (contract/sql/claim.sql); the start of the minutes-left estimate. */
		startedAt: at("started_at"),
		/** Positions searched so far; written by the engine keeper (005 `report.eta`). */
		pliesDone: integer("plies_done").notNull().default(0),
		/**
		 * The budget the engine searched at (001 `analysis.new-game-search`);
		 * null until done, or for rows migration 0011 could not fill.
		 */
		budget: text("budget").$type<"deep" | "fast">(),
	},
	(t) => [
		check(
			"analysis_state_check",
			sql`${t.state} in ('queued', 'running', 'done', 'failed')`,
		),
		check("analysis_budget_check", sql`${t.budget} in ('deep', 'fast')`),
	],
);

/** The position before move `ply`, scored from White's side. */
export const positionEval = pgTable(
	"position_eval",
	{
		gameId: text("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		ply: smallint("ply").notNull(),
		cp: integer("cp"),
		mate: integer("mate"),
		best: text("best"),
		pv: text("pv").array().notNull().default(sql`'{}'::text[]`),
	},
	(t) => [primaryKey({ columns: [t.gameId, t.ply] })],
);

/** Every legal move of a Mistake position (`analysis.all-moves-in-mistakes`). */
export const moveEval = pgTable(
	"move_eval",
	{
		gameId: text("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		ply: smallint("ply").notNull(),
		uci: text("uci").notNull(),
		cp: integer("cp"),
		mate: integer("mate"),
		nodes: integer("nodes").notNull(),
	},
	(t) => [primaryKey({ columns: [t.gameId, t.ply, t.uci] })],
);

/**
 * The Combination check of one Mistake (001 `analysis.combination-checks`):
 * how many Player moves the engine line asks for, and the line after the
 * last one for the Review (`review.continuation`).
 */
export const combination = pgTable(
	"combination",
	{
		gameId: text("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		ply: smallint("ply").notNull(),
		/** Player moves on the line, the first included. */
		length: smallint("length").notNull(),
		/** UCI, the engine line after the last Player move. */
		tailPv: text("tail_pv").array().notNull(),
		nodes: integer("nodes").notNull(),
		engineVersion: text("engine_version").notNull(),
		createdAt: at("created_at").defaultNow().notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.gameId, t.ply] }),
		check("combination_length_check", sql`${t.length} between 1 and 3`),
	],
);

/** A later move of a Combination: the opponent's reply and the line's move. */
export const combinationStep = pgTable(
	"combination_step",
	{
		gameId: text("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		ply: smallint("ply").notNull(),
		/** The Player's move number in the Combination: 2 or 3. */
		step: smallint("step").notNull(),
		/** UCI, the opponent's move into this step. */
		reply: text("reply").notNull(),
		/** The position after `reply`, with the Player to move. */
		fen: text("fen").notNull(),
		/** UCI, the engine line's move at this step. */
		lineMove: text("line_move").notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.gameId, t.ply, t.step] }),
		check("combination_step_step_check", sql`${t.step} between 2 and 3`),
	],
);

/** Every legal move of a Combination step's position, from White's side. */
export const combinationMoveEval = pgTable(
	"combination_move_eval",
	{
		gameId: text("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		ply: smallint("ply").notNull(),
		step: smallint("step").notNull(),
		uci: text("uci").notNull(),
		cp: integer("cp"),
		mate: integer("mate"),
		nodes: integer("nodes").notNull(),
	},
	(t) => [primaryKey({ columns: [t.gameId, t.ply, t.step, t.uci] })],
);

export const mistake = pgTable(
	"mistake",
	{
		gameId: text("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		ply: smallint("ply").notNull(),
		colour: text("colour").$type<Colour>().notNull(),
		fen: text("fen").notNull(),
		played: text("played").notNull(),
		/** The engine's best move in the position. */
		best: text("best").notNull(),
		winBefore: real("win_before").notNull(),
		winAfter: real("win_after").notNull(),
		loss: real("loss").notNull(),
		phase: text("phase").$type<Phase>().notNull(),
		tags: text("tags")
			.array()
			.$type<Tag[]>()
			.notNull()
			.default(sql`'{}'::text[]`),
		/** The one Weakness Area candidate this Mistake counts toward. */
		area: text("area").$type<Candidate>().notNull(),
		clockLeftCs: integer("clock_left_cs"),
		spentCs: integer("spent_cs"),
		/** True once its move_eval rows exist. */
		ready: boolean("ready").notNull().default(false),
		createdAt: at("created_at").defaultNow().notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.gameId, t.ply] }),
		check("mistake_colour_check", sql`${t.colour} in ('white', 'black')`),
		check(
			"mistake_phase_check",
			sql`${t.phase} in ('opening', 'middlegame', 'endgame')`,
		),
		check(
			"mistake_area_check",
			sql`${t.area} in ('opening', 'middlegame', 'endgame', 'rushed', 'time_trouble', 'missed_wins')`,
		),
	],
);

/** Game-level Missed Win per side (`weakness.missed-wins`). */
export const gameFlag = pgTable(
	"game_flag",
	{
		gameId: text("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
		colour: text("colour").$type<Colour>().notNull(),
		peakWin: real("peak_win").notNull(),
		missedWin: boolean("missed_win").notNull(),
		result: text("result").$type<Outcome>().notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.gameId, t.colour] }),
		check("game_flag_colour_check", sql`${t.colour} in ('white', 'black')`),
		check(
			"game_flag_result_check",
			sql`${t.result} in ('win', 'draw', 'loss')`,
		),
	],
);

/** The engine queue the Python worker claims from (contract/README.md). */
export const engineJob = pgTable(
	"engine_job",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		kind: text("kind")
			.$type<"game" | "moves" | "position" | "combination">()
			.notNull(),
		/** `game.id`, `<game.id>:<ply>` or a FEN, by kind. */
		target: text("target").notNull(),
		/**
		 * The Player who queued it first. Games are shared and the job is not
		 * theirs alone: it outlives them, and `cleanup` drops it with its Game.
		 */
		playerId: varchar("player_id", { length: 255 }).references(
			() => player.id,
			{ onDelete: "set null" },
		),
		/**
		 * 0 new Game, 1 its moves and Combination checks, 2 Backfill Game and its
		 * moves, 3 unused (Backfill moves before 0009), 4 Repertoire, 5 every
		 * other Combination check (`queue.combination-after-backfill`).
		 */
		priority: smallint("priority").notNull(),
		status: text("status")
			.$type<"queued" | "running" | "done" | "failed">()
			.notNull()
			.default("queued"),
		/** Claims so far; with `status` the fence a worker writes its results under. */
		attempts: smallint("attempts").notNull().default(0),
		/** Claims a stopping worker handed back: they do not count toward giving up. */
		handbacks: smallint("handbacks").notNull().default(0),
		heartbeatAt: at("heartbeat_at"),
		createdAt: at("created_at").defaultNow().notNull(),
		finishedAt: at("finished_at"),
	},
	(t) => [
		uniqueIndex("engine_job_queued_target_idx")
			.on(t.kind, t.target)
			.where(sql`${t.status} = 'queued'`),
		index("engine_job_claim_idx").on(t.status, t.priority, t.createdAt),
		// wakeRepertoireBuilds reads the position evaluations done since a
		// build, every 30 s; done jobs pile up, and cleanup keeps these.
		index("engine_job_position_done_idx")
			.on(t.finishedAt)
			.where(sql`${t.kind} = 'position' and ${t.status} = 'done'`),
		check(
			"engine_job_kind_check",
			sql`${t.kind} in ('game', 'moves', 'position', 'combination')`,
		),
		check("engine_job_priority_check", sql`${t.priority} between 0 and 5`),
		check(
			"engine_job_status_check",
			sql`${t.status} in ('queued', 'running', 'done', 'failed')`,
		),
	],
);

export const weaknessWeek = pgTable(
	"weakness_week",
	{
		playerId: varchar("player_id", { length: 255 })
			.notNull()
			.references(() => player.id, { onDelete: "cascade" }),
		/** The Monday the week starts on, in the Player's time zone. */
		weekStart: date("week_start", { mode: "string" }).notNull(),
		candidate: text("candidate").$type<Candidate>().notNull(),
		cost: real("cost").notNull(),
		games: integer("games").notNull(),
		thresholds: jsonObject<Thresholds>("thresholds").notNull(),
		picked: boolean("picked").notNull(),
		seq: changeSeq(),
		tx: changeTx(),
	},
	(t) => [
		primaryKey({ columns: [t.playerId, t.weekStart, t.candidate] }),
		index("weakness_week_player_tx_idx").on(t.playerId, t.tx),
		check(
			"weakness_week_candidate_check",
			sql`${t.candidate} in ('opening', 'middlegame', 'endgame', 'rushed', 'time_trouble', 'missed_wins')`,
		),
	],
);

export type { SettingPayload } from "#/lib/sync-types";

/**
 * The append-only Player log (ADR 0002). 001 writes kind `setting`, 002
 * kind `answer`, 003 kind `repertoire_edit`.
 */
export const logEntry = pgTable(
	"log_entry",
	{
		/** Made on the device, so a retried push is idempotent. */
		id: uuid("id").primaryKey(),
		playerId: varchar("player_id", { length: 255 })
			.notNull()
			.references(() => player.id, { onDelete: "cascade" }),
		/** Server order, from `change_seq`. */
		seq: changeSeq().unique(),
		tx: changeTx(),
		/** The entry format version (`LOG_ENTRY_VERSION`). */
		v: smallint("v").notNull().default(1),
		kind: text("kind").notNull(),
		madeAt: at("made_at").notNull(),
		deviceId: text("device_id").notNull(),
		payload: jsonObject<SettingPayload | AnswerPayload | RepertoireEditPayload>(
			"payload",
		).notNull(),
		receivedAt: at("received_at").defaultNow().notNull(),
	},
	(t) => [
		index("log_entry_player_kind_made_idx").on(t.playerId, t.kind, t.madeAt),
		index("log_entry_player_tx_idx").on(t.playerId, t.tx),
	],
);

/**
 * A Player's Drill (specs/002-training/plan.md, "Drill identity"). Its next
 * date is never stored: it follows from its Answers. `seq` is the server
 * change counter the device mirror (004) syncs by.
 */
export const drill = pgTable(
	"drill",
	{
		playerId: varchar("player_id", { length: 255 })
			.notNull()
			.references(() => player.id, { onDelete: "cascade" }),
		/** `m:<gameId>:<ply>`, `p:<puzzleId>` or `o:<colour>:<positionKey>:<uci>`. */
		id: text("id").notNull(),
		kind: text("kind").$type<DrillKind>().notNull(),
		source: jsonObject<DrillSource>("source").notNull(),
		/** The Mistake's Weakness Area; null for Puzzle and Opening Drills. */
		area: text("area").$type<Candidate>(),
		/** The game phase, for the phase Focus filter (`focus-rule.phase-filter`). */
		phase: text("phase").$type<Phase>(),
		addedAt: at("added_at").notNull(),
		/** Set when its Game leaves the Player or its Repertoire move changes. */
		retiredAt: at("retired_at"),
		seq: changeSeq().unique(),
		tx: changeTx(),
	},
	(t) => [
		primaryKey({ columns: [t.playerId, t.id] }),
		index("drill_player_seq_idx").on(t.playerId, t.seq),
		index("drill_player_tx_idx").on(t.playerId, t.tx),
		check(
			"drill_kind_check",
			sql`${t.kind} in ('mistake', 'puzzle', 'opening')`,
		),
		check(
			"drill_area_check",
			sql`${t.area} in ('opening', 'middlegame', 'endgame', 'rushed', 'time_trouble', 'missed_wins')`,
		),
		check(
			"drill_phase_check",
			sql`${t.phase} in ('opening', 'middlegame', 'endgame')`,
		),
	],
);

/** One lichess puzzle (CC0), filtered and upserted by the monthly import. */
export const puzzle = pgTable(
	"puzzle",
	{
		/** lichess `PuzzleId`. */
		id: text("id").primaryKey(),
		/** The position before the opponent's first move. */
		fen: text("fen").notNull(),
		/** UCI; the first move is the opponent's, then the Player's and so on. */
		moves: text("moves").array().notNull(),
		rating: integer("rating").notNull(),
		themes: text("themes").array().notNull(),
		popularity: integer("popularity").notNull(),
		plays: integer("plays").notNull(),
		importedAt: at("imported_at").defaultNow().notNull(),
	},
	(t) => [
		index("puzzle_themes_idx").using("gin", t.themes),
		index("puzzle_rating_idx").on(t.rating),
	],
);

/** One device's web push subscription for reminders (contracts/push.md). */
export const pushSubscription = pgTable(
	"push_subscription",
	{
		endpoint: text("endpoint").primaryKey(),
		playerId: varchar("player_id", { length: 255 })
			.notNull()
			.references(() => player.id, { onDelete: "cascade" }),
		p256dh: text("p256dh").notNull(),
		auth: text("auth").notNull(),
		createdAt: at("created_at").defaultNow().notNull(),
	},
	(t) => [index("push_subscription_player_idx").on(t.playerId)],
);

/**
 * One look at chess.com for one username, written by the `chesscom` check
 * job itself (005 research R1), so a check collapsed by pg-boss leaves no row.
 * Running while `finished_at` and `failed_at` are both null.
 */
export const importCheck = pgTable(
	"import_check",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		/** Lowercase chess.com username. */
		username: varchar("username", { length: 64 }).notNull(),
		startedBy: text("started_by").$type<"app" | "player">().notNull(),
		startedAt: at("started_at").notNull(),
		finishedAt: at("finished_at"),
		failedAt: at("failed_at"),
		/** Why it failed, such as "chess.com 429". */
		failure: text("failure"),
	},
	(t) => [
		index("import_check_username_started_idx").on(
			t.username,
			t.startedAt.desc(),
		),
		check(
			"import_check_started_by_check",
			sql`${t.startedBy} in ('app', 'player')`,
		),
	],
);

/** The new Games one Import Check queued at priority 0 (005 `push.after-check`). */
export const importCheckGame = pgTable(
	"import_check_game",
	{
		checkId: uuid("check_id")
			.notNull()
			.references(() => importCheck.id, { onDelete: "cascade" }),
		gameId: text("game_id")
			.notNull()
			.references(() => game.id, { onDelete: "cascade" }),
	},
	(t) => [
		primaryKey({ columns: [t.checkId, t.gameId] }),
		index("import_check_game_game_idx").on(t.gameId),
	],
);

/**
 * One row per Import Check and Player whose Game notification went out.
 * Inserted with on-conflict-do-nothing before sending (005 `push.once`).
 */
export const importCheckPush = pgTable(
	"import_check_push",
	{
		checkId: uuid("check_id")
			.notNull()
			.references(() => importCheck.id, { onDelete: "cascade" }),
		playerId: varchar("player_id", { length: 255 })
			.notNull()
			.references(() => player.id, { onDelete: "cascade" }),
		sentAt: at("sent_at").defaultNow().notNull(),
	},
	(t) => [primaryKey({ columns: [t.checkId, t.playerId] })],
);

/**
 * One row per Player and local day a reminder went out. Inserted with
 * on-conflict-do-nothing before sending, so a reminder goes out at most once
 * a day and a late minute can still catch up inside the 5-minute window.
 */
export const reminderSent = pgTable(
	"reminder_sent",
	{
		playerId: varchar("player_id", { length: 255 })
			.notNull()
			.references(() => player.id, { onDelete: "cascade" }),
		/** The Player's local date. */
		day: date("day", { mode: "string" }).notNull(),
		sentAt: at("sent_at").defaultNow().notNull(),
	},
	(t) => [primaryKey({ columns: [t.playerId, t.day] })],
);

/**
 * One Player's base tree of one colour (plan 003, "Base tree"), replaced
 * whole on each build. A build whose `inputs_hash` is unchanged writes
 * nothing (US4.2). `seq` is the server change counter the device mirror
 * (004) syncs by. The Player's edits never change it: they are log entries
 * applied on top.
 */
export const repertoireBase = pgTable(
	"repertoire_base",
	{
		playerId: varchar("player_id", { length: 255 })
			.notNull()
			.references(() => player.id, { onDelete: "cascade" }),
		colour: text("colour").$type<Colour>().notNull(),
		tree: jsonObject<BaseTree>("tree").notNull(),
		builtAt: at("built_at").notNull(),
		inputsHash: text("inputs_hash").notNull(),
		seq: changeSeq().unique(),
		tx: changeTx(),
	},
	(t) => [
		primaryKey({ columns: [t.playerId, t.colour] }),
		index("repertoire_base_player_tx_idx").on(t.playerId, t.tx),
		check(
			"repertoire_base_colour_check",
			sql`${t.colour} in ('white', 'black')`,
		),
	],
);

/**
 * The lichess opening explorer's answer for one position and band, shared
 * by every Player and fresh for 30 days (`explorer.cached`).
 */
export const explorerCache = pgTable(
	"explorer_cache",
	{
		positionKey: text("position_key").$type<PositionKey>().notNull(),
		band: smallint("band").$type<Band>().notNull(),
		body: jsonObject<ExplorerAnswer>("body").notNull(),
		fetchedAt: at("fetched_at").notNull(),
	},
	(t) => [primaryKey({ columns: [t.positionKey, t.band] })],
);

/**
 * The engine's evaluation of a Repertoire position no Game reached, from
 * White's side; written by the engine for `engine_job` kind `position`.
 */
export const repertoireEval = pgTable("repertoire_eval", {
	positionKey: text("position_key").$type<PositionKey>().primaryKey(),
	cp: integer("cp"),
	mate: integer("mate"),
	best: text("best"),
	pv: text("pv").array().notNull().default(sql`'{}'::text[]`),
	nodes: integer("nodes").notNull(),
});

/** Tunables read at run time: engine budgets and Weakness Area thresholds. */
export const appSetting = pgTable(
	"app_setting",
	{
		key: text("key").primaryKey(),
		value: jsonReadOnly("value").notNull(),
		seq: changeSeq(),
		tx: changeTx(),
	},
	(t) => [index("app_setting_tx_idx").on(t.tx)],
);

/**
 * A row that left a Player (spec 004, `mirror.incremental`), written by the
 * AFTER DELETE triggers of player_game, drill and linked_account so the
 * device deletes its copy. No foreign key to player: an account deletion
 * must not fail on it, and the triggers write none during that cascade.
 */
export const syncTombstone = pgTable(
	"sync_tombstone",
	{
		playerId: varchar("player_id", { length: 255 }).notNull(),
		/** A `SyncTable`: player_game, drill or linked_account. */
		tableName: text("table_name").notNull(),
		/** The device key: game id, Drill id or username. */
		key: text("key").notNull(),
		seq: changeSeq(),
		tx: changeTx(),
	},
	(t) => [
		primaryKey({ columns: [t.playerId, t.tableName, t.key] }),
		index("sync_tombstone_player_tx_idx").on(t.playerId, t.tx),
	],
);

export type Player = typeof player.$inferSelect;
export type LinkedAccount = typeof linkedAccount.$inferSelect;
export type ChesscomArchive = typeof chesscomArchive.$inferSelect;
export type ImportStatus = typeof importStatus.$inferSelect;
export type Game = typeof game.$inferSelect;
export type PlayerGame = typeof playerGame.$inferSelect;
export type Analysis = typeof analysis.$inferSelect;
export type PositionEvalRow = typeof positionEval.$inferSelect;
export type MoveEvalRow = typeof moveEval.$inferSelect;
export type Mistake = typeof mistake.$inferSelect;
export type Combination = typeof combination.$inferSelect;
export type CombinationStep = typeof combinationStep.$inferSelect;
export type CombinationMoveEval = typeof combinationMoveEval.$inferSelect;
export type GameFlagRow = typeof gameFlag.$inferSelect;
export type EngineJob = typeof engineJob.$inferSelect;
export type WeaknessWeek = typeof weaknessWeek.$inferSelect;
export type LogEntry = typeof logEntry.$inferSelect;
export type AppSetting = typeof appSetting.$inferSelect;
export type ImportCheck = typeof importCheck.$inferSelect;
export type Drill = typeof drill.$inferSelect;
export type Puzzle = typeof puzzle.$inferSelect;
export type PushSubscription = typeof pushSubscription.$inferSelect;
export type RepertoireBaseRow = typeof repertoireBase.$inferSelect;
export type ExplorerCacheRow = typeof explorerCache.$inferSelect;
export type RepertoireEvalRow = typeof repertoireEval.$inferSelect;
export type SyncTombstone = typeof syncTombstone.$inferSelect;
