/**
 * Text the pages show for numbers, clocks and moves. Client-safe and the same
 * on the server and in the browser, so hydration matches.
 */
import { Chess } from "chess.js";

export function formatEta(seconds: number | null): string | null {
	if (seconds === null) return null;
	if (seconds < 60) return "less than a minute";
	const minutes = Math.ceil(seconds / 60);
	if (minutes < 60) return `about ${minutes} minutes`;
	const hours = Math.floor(minutes / 60);
	const rest = minutes % 60;
	if (rest === 0) return `about ${hours} hour${hours === 1 ? "" : "s"}`;
	return `about ${hours} h ${rest} min`;
}

/** Win-chance points with one decimal. */
export function formatPoints(points: number): string {
	return points.toFixed(1);
}

/** A clock or a time spent, from centiseconds: "4.5 s" under a minute, else "m:ss". */
export function formatSeconds(cs: number | null): string | null {
	if (cs === null) return null;
	const seconds = cs / 100;
	if (seconds < 60) return `${seconds.toFixed(1)} s`;
	const whole = Math.floor(seconds);
	return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** The moves of a line in SAN, played from `fen`; stops at the first move that is not legal. */
export function uciToSan(fen: string, line: string[]): string[] {
	const chess = new Chess(fen);
	const sans: string[] = [];
	for (const uci of line) {
		try {
			const move = chess.move({
				from: uci.slice(0, 2),
				to: uci.slice(2, 4),
				promotion: uci.length > 4 ? uci.slice(4, 5) : undefined,
			});
			sans.push(move.san);
		} catch {
			break;
		}
	}
	return sans;
}

/** The move number prefix of the move about to be played in `fen`: "12." or "12...". */
export function moveNumber(fen: string): string {
	const [, side, , , , full] = fen.split(" ");
	return `${full ?? "1"}${side === "b" ? "..." : "."}`;
}
