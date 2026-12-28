/**
 * The wire types server functions return to the UI. Client-safe; dates are
 * ISO strings.
 */
import type {
	AreaCosts,
	Candidate,
	Colour,
	Phase,
	Tag,
	Thresholds,
	TimeClass,
} from "#/domain/types";

export interface LinkedAccountView {
	username: string;
	linkedAt: string;
	lastCheckAt: string | null;
	backfillState: "running" | "done";
}

export interface SettingsView {
	timeZone: string;
	focusOverride: Candidate | null;
	targetRating: { blitz: number | null; rapid: number | null };
}

export interface MeView {
	playerId: string;
	account: LinkedAccountView | null;
	setAside: { username: string; setAsideAt: string }[];
	settings: SettingsView;
}

export type LinkResultView =
	| { kind: "linked"; username: string; resumed: boolean }
	| { kind: "not_found"; username: string }
	| { kind: "chesscom_busy"; retryAt: string }
	| { kind: "invalid" };

export interface BackfillView {
	state: "none" | "running" | "done";
	total: number | null;
	imported: number;
	analysed: number;
	failed: number;
	etaSeconds: number | null;
	delayedUntil: string | null;
	noGames: boolean;
}

export interface WeaknessView {
	games: number;
	thresholds: Thresholds;
	areas: { candidate: Candidate; cost: number; mistakes: number }[];
}

export interface MistakeView {
	gameId: string;
	ply: number;
	url: string;
	endTime: string;
	colour: Colour;
	fen: string;
	played: string;
	best: string;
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
}

export interface FocusView {
	state: "picked" | "too_few";
	weekStart: string | null;
	costs: { candidate: Candidate; cost: number }[];
	auto: Candidate | null;
	override: Candidate | null;
	effective: Candidate | null;
	games: number;
	needed: number;
}

export interface ProgressView {
	ratings: {
		timeClass: TimeClass;
		points: { at: string; rating: number; gameId: string }[];
	}[];
	areaWeeks: { weekStart: string; games: number; costs: AreaCosts }[];
	targets: { blitz: number | null; rapid: number | null };
}
