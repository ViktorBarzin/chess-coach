/**
 * The Drill page's one arrangement (spec 002 `layout.drill-arrangement`,
 * mock "A. Club table"): the prompt, the board, the status line and the
 * action rows, top to bottom. The frame and its one `Chessboard` stay
 * mounted from one Drill state to the next and from one Drill to the next
 * (`layout.no-shift`): a Drill, a line or the Review only hands the frame
 * new props. Every slot has a fixed height and shows empty space when it has
 * nothing to show, so a status change never moves the board or the button
 * row.
 */
import { type CSSProperties, type ReactNode, useState } from "react";
import { Chessboard } from "react-chessboard";
import { BoardSkeleton } from "#/components/shell/skeletons";
import { Button } from "#/components/ui/button";
import type { HintStep } from "#/domain/training-types";
import type { Colour } from "#/domain/types";
import { cn } from "#/lib/utils";
import { isPromotion, ownPiece, targets } from "./moves";
import { hintSquareStyles } from "./try-controls";

/** The last move's squares: --brass at 40%, over the square's colour. */
const LAST_MOVE_TINT = "rgba(154, 115, 24, 0.4)";
const PROMOTIONS = ["q", "r", "b", "n"] as const;
const PROMOTION_LABEL = { q: "Queen", r: "Rook", b: "Bishop", n: "Knight" };
/** Piece moves animate this long when the board says so. */
const ANIMATION_MS = 200;

/** What the one board shows and takes. */
export interface BoardView {
	fen: string;
	orientation: Colour;
	/** UCI of the move that made the position, marked on its squares. */
	lastMove: string | null;
	hint: { from: string; to: string } | null;
	hintSteps: HintStep;
	/** The board takes a move now. */
	canMove: boolean;
	/** Animate the change to this position; jumps (Reset, Back, a new Drill) do not. */
	animate: boolean;
	/** `choose` opens the promotion chooser; `queen` promotes to a queen at once. */
	promotion: "choose" | "queen";
	/** Plays a move; false when the board did not take it. */
	onMove: (uci: string) => boolean;
}

/** One state of the frame, from a Drill, a line, or the Session page itself. */
export interface FrameView {
	/** Changes with each Drill, so a square picked on one is not kept on the next. */
	key: string;
	/** `drill-player` for Mistake and Puzzle Drills, `line-player` for lines. */
	testId: "drill-player" | "line-player";
	/** Extra `data-*` attributes of the frame. */
	data?: Record<string, string>;
	/** Extra `data-*` attributes of the board. */
	boardData?: Record<string, string>;
	/** Null shows the board-sized placeholder (`layout.placeholders`). */
	board: BoardView | null;
	/** The title line above the board, left. */
	prompt: ReactNode;
	/** The title line, right: countdown, clock or grade. */
	aside?: ReactNode;
	/** Under the board: the move count, or the Game's move in the Review. */
	track?: ReactNode;
	/** The status line, two lines high even when empty (`layout.no-shift`); in the Review, as high as its lines. */
	status?: ReactNode;
	/** The Review's move list, step row and Next, in place of `extra`, `row` and `below`. */
	review?: ReactNode;
	/** Above the row: play-out progress. */
	extra?: ReactNode;
	/** The one row of actions (`layout.actions-reachable`). */
	row?: ReactNode;
	/** Below the row. */
	below?: ReactNode;
}

export function DrillFrame({
	view,
	className,
}: {
	view: FrameView;
	className?: string;
}) {
	const dataAttrs = (data?: Record<string, string>) =>
		Object.fromEntries(
			Object.entries(data ?? {}).map(([k, v]) => [`data-${k}`, v]),
		);
	return (
		<section
			className={cn("flex min-h-0 flex-1 flex-col", className)}
			data-testid={view.testId}
			{...dataAttrs(view.data)}
		>
			<div className="flex h-11 shrink-0 items-center justify-between gap-3">
				<div className="min-w-0 truncate font-book text-xl font-semibold">
					{view.prompt}
				</div>
				<div className="flex shrink-0 items-center gap-2">{view.aside}</div>
			</div>
			<div
				className="relative min-h-0 flex-1 [container-type:size]"
				data-testid="drill-board-area"
			>
				<div
					className="relative mx-auto aspect-square w-[min(100cqw,100cqh)] overflow-hidden rounded-sm"
					data-testid="drill-board"
					data-orientation={view.board?.orientation ?? ""}
					data-fen={view.board?.fen ?? ""}
					data-last-move={view.board?.lastMove ?? ""}
					data-hint-from={
						view.board?.hint && view.board.hintSteps >= 1
							? view.board.hint.from
							: ""
					}
					data-hint-to={
						view.board?.hint && view.board.hintSteps >= 2
							? view.board.hint.to
							: ""
					}
					{...dataAttrs(view.boardData)}
				>
					<SessionBoard board={view.board} frameKey={view.key} />
					{view.board === null ? (
						<BoardSkeleton className="absolute inset-0" />
					) : null}
				</div>
			</div>
			{/* A fixed height, so nothing in it moves the board. */}
			<div className="flex h-[16.75rem] shrink-0 flex-col gap-1.5 pt-2">
				<div className="flex h-5 min-w-0 items-center justify-center gap-2 text-sm text-ink-soft">
					{view.track}
				</div>
				{/*
				 * In play the status line is two lines high, so a change of
				 * status never moves the row. The Review's reasons can run longer
				 * (the clock, the verdict's reason, the best move, an engine
				 * failure): there it takes the lines it needs from the move list,
				 * which scrolls inside itself, and Next stays at the bottom.
				 */}
				<div
					className={cn(
						"shrink-0 text-center text-sm leading-5",
						view.review ? "min-h-10" : "line-clamp-2 h-10 overflow-hidden",
					)}
					data-testid="drill-status"
				>
					{view.status}
				</div>
				{/* The Review's list, step row and Next, or the same height of play rows. */}
				<div className={view.review ? "min-h-0 flex-1" : "h-[11.75rem]"}>
					{view.review ?? (
						<div className="flex h-full flex-col gap-2">
							<div className="flex h-20 items-end justify-center text-sm">
								{view.extra}
							</div>
							<div className="flex h-11 gap-2" data-testid="drill-row">
								{view.row}
							</div>
							<div className="flex h-12">{view.below}</div>
						</div>
					)}
				</div>
			</div>
		</section>
	);
}

/**
 * The one `Chessboard` of the page. Tap a piece and then its target, or
 * drag it. A promotion opens the chooser when the board asks for it.
 */
function SessionBoard({
	board,
	frameKey,
}: {
	board: BoardView | null;
	frameKey: string;
}) {
	/** The square picked, kept only while the position and the Drill stay. */
	const [picked, setPicked] = useState<{
		at: string;
		key: string;
		square: string;
	} | null>(null);
	const [promotion, setPromotion] = useState<{
		at: string;
		key: string;
		from: string;
		to: string;
	} | null>(null);
	const fen = board?.fen ?? "8/8/8/8/8/8/8/8 w - - 0 1";
	const canMove = board?.canMove ?? false;
	const current = (p: { at: string; key: string } | null) =>
		p !== null && p.at === fen && p.key === frameKey && canMove;
	const selected = current(picked) ? (picked?.square ?? null) : null;
	const choosing = current(promotion) ? promotion : null;

	function tryMove(from: string, to: string): boolean {
		if (!board || !canMove || !targets(fen, from).includes(to)) return false;
		if (isPromotion(fen, from, to)) {
			if (board.promotion === "queen") return board.onMove(`${from}${to}q`);
			setPromotion({ at: fen, key: frameKey, from, to });
			return false;
		}
		return board.onMove(from + to);
	}

	const squareStyles: Record<string, CSSProperties> = {};
	if (board?.lastMove)
		for (const at of [board.lastMove.slice(0, 2), board.lastMove.slice(2, 4)])
			squareStyles[at] = { background: LAST_MOVE_TINT };
	if (board)
		Object.assign(squareStyles, hintSquareStyles(board.hint, board.hintSteps));
	if (selected) {
		squareStyles[selected] = { boxShadow: "inset 0 0 0 4px var(--ring)" };
		for (const to of targets(fen, selected))
			squareStyles[to] = {
				background:
					"radial-gradient(circle, rgb(0 0 0 / 0.25) 22%, transparent 24%)",
			};
	}
	const colour = board?.orientation ?? "white";

	return (
		<>
			<Chessboard
				options={{
					id: "drill",
					position: fen,
					boardOrientation: colour,
					allowDragging: canMove,
					allowDrawingArrows: false,
					showAnimations: board?.animate ?? false,
					animationDurationInMs: ANIMATION_MS,
					squareStyles,
					darkSquareStyle: { backgroundColor: "var(--board-dark)" },
					lightSquareStyle: { backgroundColor: "var(--board-light)" },
					canDragPiece: ({ piece }) =>
						canMove &&
						piece.pieceType.startsWith(colour === "white" ? "w" : "b"),
					onPieceDrop: ({ sourceSquare, targetSquare }) => {
						setPicked(null);
						return targetSquare ? tryMove(sourceSquare, targetSquare) : false;
					},
					onSquareClick: ({ square }) => {
						if (!canMove) return;
						if (selected && tryMove(selected, square)) {
							setPicked(null);
							return;
						}
						if (choosing) return;
						setPicked(
							square !== selected && ownPiece(fen, square)
								? { at: fen, key: frameKey, square }
								: null,
						);
					},
				}}
			/>
			{choosing && board ? (
				<div
					className="absolute inset-0 flex items-center justify-center gap-2 bg-black/40"
					data-testid="promotion"
				>
					{PROMOTIONS.map((p) => (
						<Button
							key={p}
							variant="secondary"
							className="h-11"
							data-testid={`promote-${p}`}
							onClick={() => {
								setPromotion(null);
								board.onMove(choosing.from + choosing.to + p);
							}}
						>
							{PROMOTION_LABEL[p]}
						</Button>
					))}
					<Button
						variant="ghost"
						className="h-11"
						onClick={() => setPromotion(null)}
					>
						Cancel
					</Button>
				</div>
			) : null}
		</>
	);
}
