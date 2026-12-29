/**
 * One position of the Repertoire: the board, how many of the Player's
 * Games reached it and their results from there (US1.6), the Repertoire
 * move with its correction mark, or the opponent replies with their
 * explorer share, and the edit sheet.
 */
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { Board } from "#/components/board";
import type {
	PositionKey,
	RepertoireEditPayload,
} from "#/domain/repertoire-types";
import type { Colour } from "#/domain/types";
import { EditSheet } from "./edit-sheet";
import type { PositionInfo, ReplyInfo } from "./position";

const MOVE_SOURCE = {
	most_played: "Your most played move",
	correction: "Correction: the engine's move, where yours was a Mistake",
	reply_answer: "The engine's answer to a reply you have not met",
	edit_extension: "Built below your edit",
	edit: "Your edit",
} as const;

function MoveLink({
	colour,
	to,
	children,
	testId,
}: {
	colour: Colour;
	to: PositionKey | null;
	children: ReactNode;
	testId: string;
}) {
	if (to === null) return <span data-testid={testId}>{children}</span>;
	return (
		<Link
			to="/repertoire"
			search={{ colour, key: to }}
			className="font-semibold underline underline-offset-4"
			data-testid={testId}
		>
			{children}
		</Link>
	);
}

function replySource(r: ReplyInfo): string {
	if (r.source === "edit") return "your edit";
	if (r.source === "explorer")
		return r.share === undefined
			? "common at your level"
			: `${Math.round(r.share * 100)}% of games at your level`;
	return "from your Games";
}

export function PositionView({
	colour,
	position,
	onEdit,
}: {
	colour: Colour;
	position: PositionInfo;
	onEdit: (payload: RepertoireEditPayload) => void;
}) {
	const { node, move, replies } = position;
	return (
		<section
			className="flex flex-col gap-3"
			data-testid="repertoire-position"
			data-key={position.key}
			data-player-to-move={String(position.playerToMove)}
		>
			<Board
				id="repertoire"
				fen={position.fen}
				orientation={colour}
				best={move?.uci}
			/>
			{node ? (
				<p
					className="num text-sm"
					data-testid="position-stats"
					data-reached={node.reached}
					data-w={node.results.w}
					data-d={node.results.d}
					data-l={node.results.l}
				>
					{node.reached === 0
						? "None of your Games reached this position."
						: `Reached in ${node.reached} of your Games: ${node.results.w} won, ${node.results.d} drawn, ${node.results.l} lost from here.`}
				</p>
			) : null}
			{position.pending ? (
				<p className="text-sm text-ink-soft" data-testid="position-pending">
					The rest of this line is being built.
				</p>
			) : null}
			{position.playerToMove ? (
				move ? (
					<div className="flex flex-col gap-1">
						<p>
							<span className="text-ink-soft">Your move: </span>
							<MoveLink
								colour={colour}
								to={move.child}
								testId="repertoire-move"
							>
								<span
									data-uci={move.uci}
									data-source={move.source}
									data-drill-id={move.drillId}
								>
									{move.san}
								</span>
							</MoveLink>
						</p>
						<p
							className={`text-sm ${move.source === "correction" ? "text-loss" : "text-ink-soft"}`}
							data-testid={
								move.source === "correction" ? "move-correction" : "move-source"
							}
						>
							{MOVE_SOURCE[move.source]}
						</p>
					</div>
				) : position.pending ? null : (
					<p className="text-sm text-ink-soft" data-testid="line-end">
						The line ends here.
					</p>
				)
			) : replies.length > 0 ? (
				<div className="flex flex-col gap-1">
					<p className="text-ink-soft">Opponent replies</p>
					<ul className="flex flex-col divide-y divide-rule border-y border-rule">
						{replies.map((r) => (
							<li
								key={r.uci}
								className="flex justify-between gap-3 py-1.5"
								data-testid="repertoire-reply"
								data-uci={r.uci}
								data-source={r.source}
							>
								<MoveLink
									colour={colour}
									to={r.child}
									testId={`reply-${r.uci}`}
								>
									{r.san}
								</MoveLink>
								<span className="text-sm text-ink-soft">{replySource(r)}</span>
							</li>
						))}
					</ul>
				</div>
			) : position.pending ? null : (
				<p className="text-sm text-ink-soft" data-testid="line-end">
					The line ends here.
				</p>
			)}
			<EditSheet
				key={position.key}
				colour={colour}
				position={position}
				onEdit={onEdit}
			/>
		</section>
	);
}
