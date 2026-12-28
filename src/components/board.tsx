import { Chessboard } from "react-chessboard";

import type { Colour } from "#/domain/types";

/**
 * A still board: the position, from the Player's side, with the played move
 * in red and the engine's move in green. Pieces are react-chessboard's
 * defaults, Colin M.L. Burnett's set (public/pieces/LICENSE.md), never
 * chess.com's (research R5).
 */
export function Board({
	id,
	fen,
	orientation,
	played,
	best,
}: {
	id: string;
	fen: string;
	orientation: Colour;
	played?: string;
	best?: string;
}) {
	const arrows = [
		...(played
			? [
					{
						startSquare: played.slice(0, 2),
						endSquare: played.slice(2, 4),
						color: "#c0392bcc",
					},
				]
			: []),
		...(best
			? [
					{
						startSquare: best.slice(0, 2),
						endSquare: best.slice(2, 4),
						color: "#2e8b57cc",
					},
				]
			: []),
	];
	return (
		<div
			className="aspect-square w-full overflow-hidden rounded-sm"
			data-testid="board"
		>
			<Chessboard
				options={{
					id,
					position: fen,
					boardOrientation: orientation,
					allowDragging: false,
					allowDrawingArrows: false,
					showAnimations: false,
					arrows,
					darkSquareStyle: { backgroundColor: "var(--board-dark)" },
					lightSquareStyle: { backgroundColor: "var(--board-light)" },
				}}
			/>
		</div>
	);
}
