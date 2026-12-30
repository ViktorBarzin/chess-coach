/**
 * One position of the Repertoire, on one screen (003
 * `opening-info.fits-screen`, 002 `layout.no-scroll`): above the board the
 * opening's name and ECO code; under it the Repertoire move with its
 * correction mark, or the opponent replies with their explorer share, and
 * the buttons of the edit sheet; then two tabs in the height left, the
 * main line from here (open first) with how many of the Player's Games
 * reached the position (US1.6), and the family's style note (US5). An open
 * edit sheet takes the tabs' place.
 */
import { Link } from "@tanstack/react-router";
import { type ReactNode, useMemo } from "react";

import { Board } from "#/components/board";
import { Tabs } from "#/components/shell/tabs";
import type { OpeningsTable } from "#/domain/openings";
import type {
	EffectiveTree,
	PositionKey,
	RepertoireEditPayload,
} from "#/domain/repertoire-types";
import type { Colour } from "#/domain/types";
import { EditSheet } from "./edit-sheet";
import {
	type MainLineRow,
	openingView,
	type PositionInfo,
	type ReplyInfo,
} from "./position";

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
			className="-my-2 inline-flex min-h-11 min-w-11 items-center font-semibold text-club underline underline-offset-4"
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

function MainLine({ colour, rows }: { colour: Colour; rows: MainLineRow[] }) {
	return (
		<div className="flex flex-col gap-1">
			<p className="sr-only">Main line from here</p>
			<ol
				className="flex flex-wrap gap-x-1.5 gap-y-0.5 leading-7"
				data-testid="main-line"
			>
				{rows.map((row) => (
					<li
						key={row.key}
						className="num"
						data-testid="main-line-move"
						data-uci={row.uci}
						data-by={row.by}
						data-next={String(row.next)}
					>
						{row.number ? (
							<span className="text-ink-soft">{row.number} </span>
						) : null}
						{row.child === null ? (
							<span>{row.san}</span>
						) : (
							<Link
								to="/repertoire"
								search={{ colour, key: row.child }}
								aria-current={row.next ? "step" : undefined}
								className={
									row.next
										? "rounded bg-club px-1.5 py-0.5 font-semibold text-on-club"
										: row.by === "player"
											? "font-semibold"
											: "text-ink-soft"
								}
							>
								{row.san}
							</Link>
						)}{" "}
					</li>
				))}
			</ol>
		</div>
	);
}

export function PositionView({
	colour,
	tree,
	position,
	openings,
	onEdit,
}: {
	colour: Colour;
	tree: EffectiveTree;
	position: PositionInfo;
	/** Null until the openings table loads. */
	openings: OpeningsTable | null;
	onEdit: (payload: RepertoireEditPayload) => void;
}) {
	const { opening, mainLine } = useMemo(
		() => openingView(tree, position.key, openings),
		[tree, position.key, openings],
	);
	const { node, move } = position;
	const stats = node ? (
		<p
			className="num text-xs text-ink-soft"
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
	) : null;
	return (
		<section
			className="flex min-h-0 flex-1 flex-col gap-1.5"
			data-testid="repertoire-position"
			data-key={position.key}
			data-player-to-move={String(position.playerToMove)}
		>
			{/* Always one row high, named or not, so the board never moves. */}
			<div className="flex h-9 shrink-0 items-center justify-between gap-3">
				{opening ? (
					<p
						// The ECO code comes first in the text and shows on the right.
						className="flex min-w-0 flex-1 flex-row-reverse items-center justify-between gap-3"
						data-testid="opening-name"
						data-eco={opening.eco}
					>
						<span className="num shrink-0 rounded-md bg-well px-2 py-0.5 text-sm font-bold text-ink-soft">
							{opening.eco}
						</span>{" "}
						<span className="truncate font-book text-xl font-semibold">
							{opening.name}
						</span>
					</p>
				) : null}
			</div>
			<BoardBox>
				<Board
					id="repertoire"
					fen={position.fen}
					orientation={colour}
					best={move?.uci}
				/>
			</BoardBox>
			<EditSheet
				key={position.key}
				colour={colour}
				position={position}
				onEdit={onEdit}
			>
				{({ buttons, panel }) => (
					<>
						<MoveRow colour={colour} position={position} buttons={buttons} />
						{panel ? (
							<div className="min-h-32 flex-1 overflow-y-auto overscroll-contain">
								{panel}
							</div>
						) : (
							<Tabs
								label="About this position"
								testId="position-tabs"
								className="min-h-32"
								items={[
									{
										key: "line",
										label: "Main line",
										content: (
											<div className="flex flex-col gap-2 pt-1">
												{mainLine.length > 0 ? (
													<MainLine colour={colour} rows={mainLine} />
												) : null}
												{stats}
											</div>
										),
									},
									{
										key: "note",
										label: "Note",
										disabled: !opening?.note,
										content: opening?.note ? (
											<p
												className="border-l-[3px] border-club pt-1 pl-3 font-book text-[1.0625rem] leading-snug"
												data-testid="opening-note"
											>
												{opening.note}
											</p>
										) : null,
									},
								]}
							/>
						)}
					</>
				)}
			</EditSheet>
		</section>
	);
}

/**
 * The board as wide as the column and never taller than the height left:
 * the box shrinks below its square when the screen is short, and the board
 * takes the smaller of its width and height.
 */
function BoardBox({ children }: { children: ReactNode }) {
	return (
		<div className="flex aspect-square min-h-40 w-full shrink justify-center [container-type:size]">
			<div className="aspect-square w-[min(100cqw,100cqh)]">{children}</div>
		</div>
	);
}

/** The Player's move, or the opponent replies, with the edit sheet's buttons. */
function MoveRow({
	colour,
	position,
	buttons,
}: {
	colour: Colour;
	position: PositionInfo;
	buttons: ReactNode;
}) {
	const { move, replies } = position;
	if (position.playerToMove)
		return (
			<div className="flex shrink-0 flex-col">
				<div className="flex min-h-11 items-center justify-between gap-2">
					{move ? (
						<p className="flex items-center gap-2 text-[1.0625rem] font-semibold">
							<span>Your move</span>
							<MoveLink
								colour={colour}
								to={move.child}
								testId="repertoire-move"
							>
								<span
									className="text-[1.375rem] font-extrabold"
									data-uci={move.uci}
									data-source={move.source}
									data-drill-id={move.drillId}
								>
									{move.san}
								</span>
							</MoveLink>
						</p>
					) : position.pending ? (
						<Pending />
					) : (
						<LineEnd />
					)}
					{buttons}
				</div>
				{move ? (
					<p
						className={`truncate text-xs ${move.source === "correction" ? "text-loss" : "text-ink-soft"}`}
						data-testid={
							move.source === "correction" ? "move-correction" : "move-source"
						}
					>
						{MOVE_SOURCE[move.source]}
					</p>
				) : null}
				{move && position.pending ? <Pending /> : null}
			</div>
		);
	return (
		<div className="flex shrink-0 flex-col gap-1">
			{replies.length > 0 ? (
				<div className="flex flex-col">
					<p className="text-xs font-semibold text-ink-soft">
						Opponent replies
					</p>
					<ul className="flex flex-wrap gap-x-4">
						{replies.map((r) => (
							<li
								key={r.uci}
								className="flex items-baseline gap-1.5"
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
								<span className="text-xs text-ink-soft">{replySource(r)}</span>
							</li>
						))}
					</ul>
				</div>
			) : position.pending ? (
				<Pending />
			) : (
				<LineEnd />
			)}
			{replies.length > 0 && position.pending ? <Pending /> : null}
			{buttons}
		</div>
	);
}

function Pending() {
	return (
		<p className="text-sm text-ink-soft" data-testid="position-pending">
			The rest of this line is being built.
		</p>
	);
}

function LineEnd() {
	return (
		<p className="text-sm text-ink-soft" data-testid="line-end">
			The line ends here.
		</p>
	);
}
