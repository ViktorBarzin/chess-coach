import type { MistakeView } from "#/lib/views";
import { Board } from "./board";
import { formatPoints, formatSeconds, moveNumber, uciToSan } from "./format";
import { CANDIDATE_LABEL } from "./labels";

const TAG_LABEL = {
	rushed: "Rushed",
	time_trouble: "Time Trouble",
	missed_win: "Missed Win",
} as const;

/**
 * One Mistake as a chess book prints it: the diagram, the move played with
 * its "?", the engine's move with its line, and what it cost.
 */
export function MistakeCard({ mistake }: { mistake: MistakeView }) {
	const number = moveNumber(mistake.fen);
	const [playedSan] = uciToSan(mistake.fen, [mistake.played]);
	const line = uciToSan(
		mistake.fen,
		mistake.pv.length > 0 ? mistake.pv : [mistake.best],
	);
	const [bestSan, ...rest] = line;
	const clock = formatSeconds(mistake.clockLeftCs);
	const spent = formatSeconds(mistake.spentCs);
	return (
		<article
			className="flex flex-col gap-3 border-t border-rule pt-5 first:border-t-0"
			data-testid="mistake"
			data-game={mistake.gameId}
			data-ply={mistake.ply}
		>
			<Board
				id={`m-${mistake.gameId}-${mistake.ply}`}
				fen={mistake.fen}
				orientation={mistake.colour}
				played={mistake.played}
				best={mistake.best}
			/>
			<p className="font-book text-lg">
				<span className="num">{number}</span>{" "}
				<span className="font-semibold" data-testid="mistake-played">
					{playedSan ?? mistake.played}?
				</span>{" "}
				<span className="num text-loss">-{formatPoints(mistake.loss)}</span>
			</p>
			<p className="font-book">
				<span className="text-ink-soft">Better </span>
				<span className="font-semibold text-gain" data-testid="mistake-best">
					{bestSan ?? mistake.best}
				</span>
				{rest.length > 0 ? (
					<span className="text-ink-soft" data-testid="mistake-line">
						{" "}
						{rest.join(" ")}
					</span>
				) : null}
			</p>
			<dl className="num flex flex-wrap gap-x-5 gap-y-1 text-sm">
				<div className="flex gap-1">
					<dt className="text-ink-soft">Win chance</dt>
					<dd>
						{formatPoints(mistake.winBefore)} to{" "}
						{formatPoints(mistake.winAfter)}
					</dd>
				</div>
				{clock ? (
					<div className="flex gap-1">
						<dt className="text-ink-soft">Clock</dt>
						<dd>{clock}</dd>
					</div>
				) : null}
				{spent ? (
					<div className="flex gap-1">
						<dt className="text-ink-soft">Spent</dt>
						<dd>{spent}</dd>
					</div>
				) : null}
			</dl>
			<p className="text-sm text-ink-soft">
				{CANDIDATE_LABEL[mistake.phase]}
				{mistake.tags.map((t) => `, ${TAG_LABEL[t]}`).join("")}.{" "}
				<a
					href={mistake.url}
					target="_blank"
					rel="noreferrer"
					className="underline underline-offset-4"
				>
					Game on chess.com, {mistake.endTime.slice(0, 10)}
				</a>
			</p>
		</article>
	);
}
