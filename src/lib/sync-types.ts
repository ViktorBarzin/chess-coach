/**
 * The sync contract between the device and the server (spec 004,
 * contracts/sync-api.md), and the device-side interfaces the store, the sync
 * engine and the UI share. Client-safe: zod and types only, no server import.
 */
import { z } from "zod";

import type {
	BaseTree,
	RepertoireEditPayload,
} from "#/domain/repertoire-types";
import type {
	AnswerPayload,
	DrillKind,
	DrillSource,
	MoveScore,
	PuzzleInfo,
} from "#/domain/training-types";
import {
	CANDIDATES,
	type Candidate,
	type Colour,
	type Outcome,
	type Phase,
	type Tag,
	type Thresholds,
	type TimeClass,
} from "#/domain/types";
import type { CombinationView } from "#/lib/views";

/**
 * The log entry format this build writes; it reads every older one too.
 * 2: an Answer may carry `wrongTry`, `hints` and `shown` (spec 002). A server
 * on 1 answers 409 upgrade to them instead of refusing the entry for good.
 */
export const LOG_ENTRY_VERSION = 2;
/** Entries per push. */
export const PUSH_MAX = 500;
export const PULL_LIMIT_DEFAULT = 500;
export const PULL_LIMIT_MAX = 2000;
/** The most held puzzle ids one puzzles request lists. */
export const HAVE_MAX = 2000;
/** Reserve puzzles the device holds per candidate (`mirror.puzzle-reserve`). */
export const RESERVE_TARGET = 200;
/** The Web Lock only the syncing tab holds. */
export const SYNC_LOCK = "chess-coach-sync";
/** A push follows this long after each `appendLog`. */
export const PUSH_DELAY_MS = 2000;
/** Sync runs this often while the page is visible. */
export const SYNC_INTERVAL_MS = 60000;

export type LogKind = "answer" | "repertoire_edit" | "setting";

/** A `setting` entry's payload: one key's new value. */
export interface SettingPayload {
	key: string;
	value: unknown;
}

/** One entry of the Player's append-only log (ADR 0002). */
export interface LogEntry {
	/** UUIDv7, made on the device. */
	id: string;
	/** The format version, 1 to `LOG_ENTRY_VERSION`. */
	v: number;
	kind: LogKind;
	/** The device clock, ISO 8601 with offset. */
	madeAt: string;
	deviceId: string;
	payload: AnswerPayload | RepertoireEditPayload | SettingPayload;
}

/**
 * One entry at the push boundary. `v` parses any integer, so an unknown
 * version reaches the server's 409 instead of a 400; the server re-validates
 * the payload per kind.
 */
export const logEntrySchema = z.object({
	id: z.uuid(),
	v: z.number().int().min(1),
	kind: z.enum(["answer", "repertoire_edit", "setting"]),
	madeAt: z.iso.datetime({ offset: true }),
	deviceId: z.string().min(1).max(64),
	payload: z.record(z.string(), z.unknown()),
});

/** 200: every ID now on the server, including ones it already had. */
export interface PushResponse {
	stored: string[];
}

/**
 * 400: nothing stored. Lists every entry that failed the schema or a domain
 * refusal such as AnswerRefused or RepertoireEditRefused.
 */
export interface PushInvalid {
	invalid: { id: string; reason: string }[];
}

/** 409: an entry's `v` is newer than the server knows. */
export interface PushUpgrade {
	upgrade: true;
}

// Wire rows: dates are ISO strings.

export interface DrillRow {
	id: string;
	kind: DrillKind;
	source: DrillSource;
	area: Candidate | null;
	phase: Phase | null;
	addedAt: string;
	retiredAt: string | null;
	/** The puzzle of a Puzzle Drill; null for other kinds. */
	puzzle: PuzzleInfo | null;
}

export interface MistakeWire {
	ply: number;
	fen: string;
	played: string;
	best: string;
	/** The position_eval pv at that ply; [] if none. */
	pv: string[];
	winBefore: number;
	winAfter: number;
	loss: number;
	phase: Phase;
	tags: Tag[];
	area: Candidate;
	clockLeftCs: number | null;
	spentCs: number | null;
	ready: boolean;
	createdAt: string;
	/** Sorted by uci. */
	moveEvals: MoveScore[];
	/**
	 * The Combination checks (004 `mirror.combination`); absent until they
	 * exist, and in replicas stored before them.
	 */
	combination?: CombinationView;
}

/** One Game of the Player with what the device shows and drills of it. */
export interface GameBundle {
	gameId: string;
	username: string;
	colour: Colour;
	source: "backfill" | "new";
	game: {
		url: string;
		white: string;
		black: string;
		whiteRating: number;
		blackRating: number;
		timeClass: TimeClass;
		timeControl: string;
		endTime: string;
		whiteResult: string;
		blackResult: string;
	};
	/**
	 * UCI moves of the Game (005 `report.board`). Absent in replicas stored
	 * before 005 until the device pulls the bundle again (migration 0011
	 * resends every bundle).
	 */
	moves?: string[];
	analysis: {
		state: "queued" | "running" | "done" | "failed";
		derivedAt: string | null;
		/** `analysis.budget = 'fast'` (005 `report.quick-note`); absent before 005. */
		quick?: boolean;
	} | null;
	/** The Player's colour. */
	flag: { peakWin: number; missedWin: boolean; result: Outcome } | null;
	/** The Player's colour only. */
	mistakes: MistakeWire[];
}

export interface RepertoireBaseWire {
	colour: Colour;
	tree: BaseTree;
	builtAt: string;
	inputsHash: string;
}

export interface WeaknessWeekWire {
	weekStart: string;
	candidate: Candidate;
	cost: number;
	games: number;
	thresholds: Thresholds;
	picked: boolean;
}

export interface LinkedAccountWire {
	username: string;
	active: boolean;
	linkedAt: string;
	setAsideAt: string | null;
	backfillState: "running" | "done";
	lastCheckAt: string | null;
}

export interface AppSettingWire {
	key: string;
	value: unknown;
}

export type SyncTable =
	| "drill"
	| "player_game"
	| "repertoire_base"
	| "weakness_week"
	| "linked_account"
	| "app_setting";

/**
 * The row each table sends. Keys: drill id, game id, colour,
 * `${weekStart}:${candidate}`, username, setting key.
 */
export interface RowOf {
	drill: DrillRow;
	player_game: GameBundle;
	repertoire_base: RepertoireBaseWire;
	weakness_week: WeaknessWeekWire;
	linked_account: LinkedAccountWire;
	app_setting: AppSettingWire;
}

export type Change = {
	[T in SyncTable]:
		| { table: T; key: string; seq: number; row: RowOf[T] }
		| { table: T; key: string; seq: number; deleted: true };
}[SyncTable];

/**
 * The pull query. `cursor` is the device's watermark; while a pass pages
 * (`more`), the device sends back `passXmin` and `after` from `pass`.
 */
export interface PullQuery {
	cursor: number;
	limit: number;
	passXmin?: number;
	after?: number;
}

export const pullQuerySchema = z.object({
	cursor: z.coerce.number().int().min(0).default(0),
	limit: z.coerce
		.number()
		.int()
		.min(1)
		.max(PULL_LIMIT_MAX)
		.default(PULL_LIMIT_DEFAULT),
	passXmin: z.coerce.number().int().min(0).optional(),
	after: z.coerce.number().int().min(0).optional(),
});

export interface PullResponse {
	/** In seq order. */
	changes: Change[];
	/** In seq order. */
	entries: (LogEntry & { seq: number })[];
	/** The new watermark; equals the request cursor while `more`. */
	cursor: number;
	/**
	 * The highest seq of this Player's synced rows, entries, tombstones and
	 * app_setting at this snapshot.
	 */
	head: number;
	more: boolean;
	/** Send back on the next page while `more`. */
	pass: { xmin: number; after: number } | null;
}

export interface PuzzlesRequest {
	candidate: Candidate;
	/** 1..RESERVE_TARGET */
	need: number;
	/** Puzzle ids the device holds, at most HAVE_MAX. */
	have: string[];
}

export const puzzlesRequestSchema = z.object({
	candidate: z.enum(CANDIDATES as [Candidate, ...Candidate[]]),
	need: z.number().int().min(1).max(RESERVE_TARGET),
	have: z.array(z.string()).max(HAVE_MAX),
});

export interface PuzzlesResponse {
	puzzles: PuzzleInfo[];
	/** Fewer than `need` exist. */
	exhausted: boolean;
}

// Device-side contracts.

export type LogState = "unsent" | "sent" | "rejected";

export type StoredLogEntry = LogEntry & {
	state: LogState;
	/** Made on this device. */
	own: boolean;
	/** The server's seq; null until pulled back. */
	seq: number | null;
	reason?: string;
};

export interface DeviceMeta {
	playerId: string;
	deviceId: string;
	cursor: number;
	head: number;
	seenSeq: number;
	lastSyncAt: string | null;
	schemaVersion: number;
	persisted: boolean | null;
	passXmin: number | null;
	after: number | null;
}

export interface ReserveNeed {
	candidate: Candidate;
	need: number;
	exhausted: boolean;
}

/** What the reserve top-up asks for: every held puzzle id, and each candidate's need. */
export interface ReserveNeeds {
	have: string[];
	needs: ReserveNeed[];
}

export interface DeviceStore {
	meta(): Promise<DeviceMeta>;
	setMeta(p: Partial<DeviceMeta>): Promise<void>;
	/**
	 * One readwrite transaction with `{durability: "strict"}`, resolved on
	 * `tx.done`. The same id twice is a no-op.
	 */
	appendLog(e: LogEntry): Promise<void>;
	/** State unsent and own, ordered by (madeAt, id). */
	unsent(limit: number): Promise<LogEntry[]>;
	markSent(ids: string[]): Promise<void>;
	markRejected(items: { id: string; reason: string }[]): Promise<void>;
	counts(): Promise<{ unsent: number; rejected: number }>;
	/**
	 * One transaction: upsert each change whose seq is newer than the stored
	 * one, delete on `deleted`, store entries as sent (an own unsent entry
	 * becomes sent), raise seenSeq and set head. When `!more`, set cursor and
	 * lastSyncAt and clear passXmin and after; else store `pass`.
	 */
	applyPull(page: PullResponse): Promise<void>;
	/**
	 * Evicts reserve puzzles outside rating plus or minus PUZZLE_RATING_BAND
	 * or already a Drill, then need = RESERVE_TARGET minus held. `have` lists
	 * every held puzzle once, whatever its candidate.
	 */
	reserveNeeds(rating: number): Promise<ReserveNeeds>;
	addReserve(
		candidate: Candidate,
		puzzles: PuzzleInfo[],
		exhausted: boolean,
	): Promise<void>;
}

export type TransportResult<T> =
	| { kind: "ok"; value: T }
	| { kind: "invalid"; invalid: PushInvalid["invalid"] }
	| { kind: "upgrade" }
	| { kind: "unauthorized" }
	| { kind: "offline" }
	| { kind: "error"; status: number };

export interface SyncTransport {
	push(entries: LogEntry[]): Promise<TransportResult<PushResponse>>;
	pull(q: PullQuery): Promise<TransportResult<PullResponse>>;
	puzzles(r: PuzzlesRequest): Promise<TransportResult<PuzzlesResponse>>;
}

export interface SyncStatus {
	state: "idle" | "syncing" | "offline" | "signed_out" | "upgrade" | "error";
	unsent: number;
	rejected: number;
	lastSyncAt: string | null;
	/** Ready Offline; null until known. */
	ready: boolean | null;
}
