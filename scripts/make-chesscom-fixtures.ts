/**
 * Writes test/fixtures/chesscom/: generated chess.com players whose monthly
 * archives follow chess.com's JSON shape (docs/research/game-data-sources.md,
 * "Per-game JSON shape"), with `[%clk]` comments in every PGN. Nothing is
 * recorded from chess.com: the Games are random legal games from a seeded
 * generator, so every run writes the same files.
 *
 *   bun scripts/make-chesscom-fixtures.ts [--out test/fixtures/chesscom]
 *
 * Players:
 * - fixtureplayer: 335 blitz and rapid Games over 2026/09 to 2026/12, plus
 *   bullet, daily, chess960 and custom-start Games and one Game with no clocks.
 * - rivalplayer: shares 5 Games with fixtureplayer, plus 3 of its own.
 * - smallplayer: 40 blitz and rapid Games.
 * - emptyplayer: only bullet Games.
 *
 * Tests import `makeGame` to build a Game to add to the fake while it runs.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { Chess } from "chess.js";

export const START_FEN =
	"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const CUSTOM_FEN = "4k3/pppppppp/8/8/8/8/PPPPPPPP/4K3 w - - 0 1";
const CHESS960_FEN = "bnrkqrnb/pppppppp/8/8/8/8/PPPPPPPP/BNRKQRNB w - - 0 1";

export interface ChesscomSide {
	rating: number;
	result: string;
	"@id": string;
	username: string;
	uuid: string;
}

/** One Game as chess.com's monthly archive returns it. */
export interface ChesscomGame {
	url: string;
	pgn: string;
	time_control: string;
	end_time: number;
	rated: boolean;
	tcn: string;
	uuid: string;
	initial_setup: string;
	fen: string;
	time_class: string;
	rules: string;
	white: ChesscomSide;
	black: ChesscomSide;
	eco: string;
}

/** One fixture player: a profile and the Games of each archive month. */
export interface FixturePlayer {
	profile: Record<string, unknown>;
	/** `YYYY/MM` to the Games that ended in it, ascending by end time. */
	months: Record<string, ChesscomGame[]>;
}

/** mulberry32: a small seeded generator, so fixtures never change between runs. */
export function seeded(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function uuidFrom(random: () => number): string {
	const hex = Array.from({ length: 32 }, () =>
		Math.floor(random() * 16).toString(16),
	).join("");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
}

function clockText(cs: number): string {
	const tenths = Math.floor(cs / 10);
	const h = Math.floor(tenths / 36000);
	const m = Math.floor((tenths % 36000) / 600);
	const s = Math.floor((tenths % 600) / 10);
	const f = tenths % 10;
	return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${f}`;
}

function pgnDate(date: Date, sep: string): string {
	return [
		date.getUTCFullYear(),
		String(date.getUTCMonth() + 1).padStart(2, "0"),
		String(date.getUTCDate()).padStart(2, "0"),
	].join(sep);
}

const RESULTS = [
	["win", "resigned", "1-0"],
	["checkmated", "win", "0-1"],
	["win", "timeout", "1-0"],
	["agreed", "agreed", "1/2-1/2"],
	["resigned", "win", "0-1"],
	["repetition", "repetition", "1/2-1/2"],
] as const;

export interface MakeGameOptions {
	seed: number;
	white: string;
	black: string;
	endTime: Date;
	timeClass?: "bullet" | "blitz" | "rapid" | "daily";
	rules?: "chess" | "chess960";
	/** Start from a custom position (rules stay "chess"). */
	customStart?: boolean;
	/** Leave out the `[%clk]` comments. */
	noClocks?: boolean;
	/** Half-moves to try to play; the game may end sooner by mate. */
	plies?: number;
}

const TIME_CONTROLS = {
	bullet: "60",
	blitz: "180+2",
	rapid: "600",
	daily: "1/86400",
} as const;

/** A random legal Game in chess.com's JSON shape. Same options, same Game. */
export function makeGame(opts: MakeGameOptions): ChesscomGame {
	const random = seeded(opts.seed);
	const timeClass = opts.timeClass ?? "blitz";
	const rules = opts.rules ?? "chess";
	const startFen =
		rules === "chess960"
			? CHESS960_FEN
			: opts.customStart
				? CUSTOM_FEN
				: START_FEN;
	const chess = new Chess(startFen);
	const plies = opts.plies ?? 16 + Math.floor(random() * 30);
	const timeControl = TIME_CONTROLS[timeClass];
	const [baseS, incS] = timeControl.includes("/")
		? [86400, 0]
		: timeControl.split("+").map(Number).concat(0);
	const clocks = [(baseS ?? 0) * 100, (baseS ?? 0) * 100];
	const parts: string[] = [];
	for (let ply = 0; ply < plies; ply++) {
		const moves = chess.moves();
		if (moves.length === 0) break;
		const san = moves[Math.floor(random() * moves.length)] as string;
		chess.move(san);
		const side = ply % 2;
		const spent = Math.floor(random() * 1200);
		clocks[side] = Math.max(
			10,
			(clocks[side] ?? 0) - spent + (incS ?? 0) * 100,
		);
		const number = Math.floor(ply / 2) + 1;
		const prefix = side === 0 ? `${number}.` : `${number}...`;
		const clock = opts.noClocks
			? ""
			: ` {[%clk ${clockText(clocks[side] ?? 0)}]}`;
		parts.push(`${prefix} ${san}${clock}`);
	}
	const [whiteResult, blackResult, result] = RESULTS[
		Math.floor(random() * RESULTS.length)
	] as (typeof RESULTS)[number];
	const id = uuidFrom(random);
	const gameNumber = 100000000000 + Math.floor(random() * 99999999999);
	const whiteRating = 1300 + Math.floor(random() * 500);
	const blackRating = 1300 + Math.floor(random() * 500);
	const endDate = opts.endTime;
	const headers: [string, string][] = [
		["Event", "Live Chess"],
		["Site", "Chess.com"],
		["Date", pgnDate(endDate, ".")],
		["Round", "-"],
		["White", opts.white],
		["Black", opts.black],
		["Result", result],
		...(startFen === START_FEN
			? []
			: ([
					["SetUp", "1"],
					["FEN", startFen],
				] as [string, string][])),
		["WhiteElo", String(whiteRating)],
		["BlackElo", String(blackRating)],
		["TimeControl", timeControl],
		["Link", `https://www.chess.com/game/live/${gameNumber}`],
	];
	const pgn = `${headers.map(([k, v]) => `[${k} "${v}"]`).join("\n")}\n\n${parts.join(" ")} ${result}\n`;
	const side = (username: string, rating: number, res: string) => ({
		rating,
		result: res,
		"@id": `https://api.chess.com/pub/player/${username.toLowerCase()}`,
		username,
		uuid: uuidFrom(seeded(hashString(username))),
	});
	return {
		url: `https://www.chess.com/game/live/${gameNumber}`,
		pgn,
		time_control: timeControl,
		end_time: Math.floor(endDate.getTime() / 1000),
		rated: true,
		tcn: "",
		uuid: id,
		initial_setup: startFen,
		fen: chess.fen(),
		time_class: timeClass,
		rules,
		white: side(opts.white, whiteRating, whiteResult),
		black: side(opts.black, blackRating, blackResult),
		eco: "https://www.chess.com/openings/Generated-Fixture",
	};
}

function hashString(text: string): number {
	let h = 2166136261;
	for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
	return h >>> 0;
}

/** `YYYY/MM` of a Date in UTC: the archive month chess.com files a Game under. */
export function monthOf(date: Date): string {
	return `${date.getUTCFullYear()}/${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function profile(username: string): Record<string, unknown> {
	return {
		"@id": `https://api.chess.com/pub/player/${username.toLowerCase()}`,
		url: `https://www.chess.com/member/${username.toLowerCase()}`,
		username: username.toLowerCase(),
		player_id: hashString(username) % 100000000,
		followers: 3,
		country: "https://api.chess.com/pub/country/XX",
		last_online: 1797000000,
		joined: 1580000000,
		status: "basic",
		is_streamer: false,
		verified: false,
		league: "Wood",
		streaming_platforms: [],
	};
}

interface Spec {
	month: [number, number];
	count: number;
	timeClass: MakeGameOptions["timeClass"];
	opponent?: string;
	extra?: Partial<MakeGameOptions>;
}

/**
 * Games spread over a month at fixed steps (UTC), up to day `lastDay`, so
 * end times are distinct and ordered.
 */
function gamesFor(
	username: string,
	specs: Spec[],
	seedBase: number,
	lastDay = 28,
): ChesscomGame[] {
	const games: ChesscomGame[] = [];
	let seed = seedBase;
	for (const spec of specs) {
		const [year, month] = spec.month;
		const start = Date.UTC(year, month - 1, 1, 1);
		const span = (lastDay - 1) * 86400_000;
		for (let i = 0; i < spec.count; i++) {
			seed++;
			const offset = Math.floor(((i + 0.5) * span) / spec.count);
			const minuteJitter = (seed % 7) * 60_000 + (seed % 59) * 1000;
			const endTime = new Date(start + offset + minuteJitter);
			const opponent = spec.opponent ?? `Opponent${seed % 50}`;
			const asWhite = seed % 2 === 0;
			games.push(
				makeGame({
					seed,
					white: asWhite ? username : opponent,
					black: asWhite ? opponent : username,
					endTime,
					timeClass: spec.timeClass,
					...spec.extra,
				}),
			);
		}
	}
	return games;
}

function byMonth(games: ChesscomGame[]): Record<string, ChesscomGame[]> {
	const months: Record<string, ChesscomGame[]> = {};
	for (const g of [...games].sort((a, b) => a.end_time - b.end_time)) {
		const key = monthOf(new Date(g.end_time * 1000));
		months[key] ??= [];
		months[key].push(g);
	}
	return months;
}

/** Every fixture player, by lowercase username. */
export function buildFixtures(): Record<string, FixturePlayer> {
	const FP = "FixturePlayer";
	const fixtureGames = gamesFor(
		FP,
		[
			{ month: [2026, 9], count: 45, timeClass: "blitz" },
			{ month: [2026, 9], count: 40, timeClass: "rapid" },
			{ month: [2026, 9], count: 6, timeClass: "bullet" },
			{ month: [2026, 10], count: 80, timeClass: "blitz" },
			{ month: [2026, 10], count: 2, timeClass: "daily" },
			{ month: [2026, 11], count: 79, timeClass: "rapid" },
			{
				month: [2026, 11],
				count: 1,
				timeClass: "blitz",
				extra: { noClocks: true },
			},
			{ month: [2026, 11], count: 5, timeClass: "bullet" },
			{
				month: [2026, 11],
				count: 1,
				timeClass: "blitz",
				extra: { rules: "chess960" },
			},
			{
				month: [2026, 11],
				count: 1,
				timeClass: "blitz",
				extra: { customStart: true },
			},
		],
		1000,
	).concat(
		// December runs to the 20th: tests take "now" as 2026-12-21.
		gamesFor(
			FP,
			[{ month: [2026, 12], count: 85, timeClass: "blitz" }],
			5000,
			20,
		),
		gamesFor(
			FP,
			[
				{
					month: [2026, 12],
					count: 5,
					timeClass: "rapid",
					opponent: "RivalPlayer",
				},
			],
			6000,
			20,
		),
	);
	const shared = fixtureGames.filter(
		(g) =>
			g.white.username === "RivalPlayer" || g.black.username === "RivalPlayer",
	);
	const rivalGames = gamesFor(
		"RivalPlayer",
		[{ month: [2026, 12], count: 3, timeClass: "blitz" }],
		7000,
		20,
	).concat(shared);
	const smallGames = gamesFor(
		"SmallPlayer",
		[
			{ month: [2026, 11], count: 20, timeClass: "blitz" },
			{ month: [2026, 12], count: 20, timeClass: "rapid" },
			{ month: [2026, 12], count: 3, timeClass: "bullet" },
		],
		8000,
		20,
	);
	const emptyGames = gamesFor(
		"EmptyPlayer",
		[{ month: [2026, 12], count: 6, timeClass: "bullet" }],
		9000,
		20,
	);
	return {
		fixtureplayer: { profile: profile(FP), months: byMonth(fixtureGames) },
		rivalplayer: {
			profile: profile("RivalPlayer"),
			months: byMonth(rivalGames),
		},
		smallplayer: {
			profile: profile("SmallPlayer"),
			months: byMonth(smallGames),
		},
		emptyplayer: {
			profile: profile("EmptyPlayer"),
			months: byMonth(emptyGames),
		},
	};
}

export const DEFAULT_FIXTURES_DIR = resolve(
	import.meta.dir,
	"../test/fixtures/chesscom",
);

if (import.meta.main) {
	const { values } = parseArgs({
		options: { out: { type: "string", default: DEFAULT_FIXTURES_DIR } },
	});
	const out = resolve(values.out ?? DEFAULT_FIXTURES_DIR);
	mkdirSync(out, { recursive: true });
	for (const [username, player] of Object.entries(buildFixtures())) {
		writeFileSync(
			resolve(out, `${username}.json`),
			`${JSON.stringify(player, null, "\t")}\n`,
		);
	}
	console.log(`wrote ${out}`);
}
