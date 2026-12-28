import { Chess } from "chess.js";

/**
 * The main line of a PGN as UCI moves, and the clock after each move in
 * centiseconds from its `[%clk h:mm:ss(.f)]` comment. `clocksCs` is null
 * when any move lacks a clock. Throws on an illegal PGN.
 */
export function parsePgn(pgn: string): {
	moves: string[];
	clocksCs: number[] | null;
} {
	const chess = new Chess();
	chess.loadPgn(pgn);
	const moves = chess.history({ verbose: true }).map((m) => m.lan);
	const clocks = mainLineClocks(pgn);
	const complete =
		clocks.length === moves.length &&
		Array.from(clocks).every((c) => c !== undefined);
	return { moves, clocksCs: complete ? (clocks as number[]) : null };
}

/** The `[%clk]` reading after each main-line move; a hole where a move has none. */
function mainLineClocks(pgn: string): (number | undefined)[] {
	const movetext = pgn
		.split(/\r?\n/)
		.filter((line) => !line.trimStart().startsWith("["))
		.join(" ");
	const clocks: (number | undefined)[] = [];
	let moveCount = 0;
	let depth = 0;
	const tokens = /\{([^}]*)\}|(\()|(\))|([^\s{}()]+)/g;
	for (const [, comment, open, close, word] of movetext.matchAll(tokens)) {
		if (open) depth++;
		else if (close) depth--;
		else if (depth > 0) continue;
		else if (comment !== undefined) {
			const clk = /\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/.exec(comment);
			if (clk && moveCount > 0) {
				const seconds =
					Number(clk[1]) * 3600 + Number(clk[2]) * 60 + Number(clk[3]);
				clocks[moveCount - 1] = Math.round(seconds * 100);
			}
		} else if (word && isMove(word)) {
			moveCount++;
			clocks.length = moveCount;
		}
	}
	return clocks;
}

/** A movetext word that is a move: not a move number, NAG or result. */
function isMove(word: string): boolean {
	const rest = word.replace(/^\d+\.+/, "");
	return rest !== "" && !/^(\$\d+|1-0|0-1|1\/2-1\/2|\*)$/.test(rest);
}
