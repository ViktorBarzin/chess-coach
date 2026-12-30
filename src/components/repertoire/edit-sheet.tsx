/**
 * The edit sheet of one position (spec 003, User Story 3): replace the
 * Player's move with another legal move, add an opponent reply, remove a
 * reply, or reset an edit. Before a replacement is confirmed, the
 * on-device engine compares it with its best move and shows the loss when
 * it is 10 points or more (`edit.shows-loss`). Keyed by the position, so
 * moving to another position closes whatever was open.
 *
 * The caller places its two parts (`children`): the buttons that open it,
 * beside the Player's move or the replies, and the open sheet, which takes
 * the place of the main line and note tabs while it is open, so the page
 * stays one screen (002 `layout.no-scroll`).
 */
import { type ReactNode, useEffect, useState } from "react";

import { lossAgainstBest } from "#/client/drill-player/line-engine";
import { useEngine } from "#/client/engine/context";
import { formatPoints, uciToSan } from "#/components/format";
import { Button } from "#/components/ui/button";
import { legalMoves } from "#/domain/position-key";
import {
	CORRECTION_POINTS,
	type RepertoireEditPayload,
} from "#/domain/repertoire-types";
import type { Colour } from "#/domain/types";
import type { PositionInfo } from "./position";

type Mode =
	| { name: "closed" }
	| { name: "replace" }
	/** `loss`: null while the engine checks, "failed" when it could not. */
	| { name: "confirm"; uci: string; loss: number | null | "failed" }
	| { name: "add" }
	| { name: "remove"; uci: string };

export interface EditSheetParts {
	/** The buttons that open the sheet; null while it is open or has nothing to edit. */
	buttons: ReactNode;
	/** The open sheet; null while it is closed. */
	panel: ReactNode;
}

export function EditSheet({
	colour,
	position,
	onEdit,
	children,
}: {
	colour: Colour;
	position: PositionInfo;
	onEdit: (payload: RepertoireEditPayload) => void;
	children: (parts: EditSheetParts) => ReactNode;
}) {
	const [mode, setMode] = useState<Mode>({ name: "closed" });
	const getEngine = useEngine();
	const { key, fen, move, replies } = position;

	const check = mode.name === "confirm" && mode.loss === null ? mode.uci : null;
	useEffect(() => {
		if (check === null) return;
		let alive = true;
		const done = (loss: number | "failed") => {
			if (alive)
				setMode((m) =>
					m.name === "confirm" && m.uci === check ? { ...m, loss } : m,
				);
		};
		Promise.resolve()
			.then(() => lossAgainstBest(getEngine(), fen, check))
			.then(done, (error: unknown) => {
				console.error("edit sheet: the device engine failed", error);
				done("failed");
			});
		return () => {
			alive = false;
		};
	}, [check, fen, getEngine]);

	const san = (uci: string) => uciToSan(fen, [uci])[0] ?? uci;
	const edit = (
		payload: Omit<RepertoireEditPayload, "colour" | "positionKey">,
	) => {
		onEdit({ colour, positionKey: key, ...payload });
		setMode({ name: "closed" });
	};

	if (position.playerToMove) {
		if (!move) return children({ buttons: null, panel: null });
		if (mode.name === "closed")
			return children({
				buttons: (
					<div className="flex shrink-0 gap-1" data-testid="edit-sheet">
						<Button
							variant="ghost"
							size="sm"
							className="text-club"
							data-testid="edit-replace"
							onClick={() => setMode({ name: "replace" })}
						>
							<PencilIcon />
							Change
						</Button>
						{move.source === "edit" ? (
							<Button
								variant="ghost"
								size="sm"
								data-testid="edit-reset"
								onClick={() => edit({ op: "reset" })}
							>
								Undo edit
							</Button>
						) : null}
					</div>
				),
				panel: null,
			});
		return children({
			buttons: null,
			panel: (
				<section className="flex flex-col gap-2" data-testid="edit-sheet">
					{mode.name === "replace" ? (
						<MovePicker
							title={`Instead of ${move.san}, play`}
							fen={fen}
							exclude={[move.uci]}
							onPick={(uci) => setMode({ name: "confirm", uci, loss: null })}
							onCancel={() => setMode({ name: "closed" })}
						/>
					) : null}
					{mode.name === "confirm" ? (
						<div className="flex flex-col gap-2" data-testid="edit-check">
							<p>
								Play <span className="font-semibold">{san(mode.uci)}</span>{" "}
								instead of <span className="font-semibold">{move.san}</span>?
							</p>
							{mode.loss === null ? (
								<p
									className="text-sm text-ink-soft"
									data-testid="edit-checking"
								>
									Checking {san(mode.uci)} with the engine...
								</p>
							) : mode.loss === "failed" ? (
								<p
									className="text-sm text-ink-soft"
									data-testid="edit-check-failed"
								>
									The engine on this device could not check this move.
								</p>
							) : mode.loss >= CORRECTION_POINTS ? (
								<p
									role="alert"
									className="text-sm text-loss"
									data-testid="edit-loss"
									data-loss={mode.loss.toFixed(1)}
								>
									{san(mode.uci)} loses {formatPoints(mode.loss)} points of win
									chance against the engine's best move.
								</p>
							) : (
								<p
									className="text-sm text-ink-soft"
									data-testid="edit-no-loss"
									data-loss={mode.loss.toFixed(1)}
								>
									{san(mode.uci)} is within {CORRECTION_POINTS} points of the
									engine's best move.
								</p>
							)}
							<div className="flex gap-2">
								<Button
									data-testid="edit-confirm"
									disabled={mode.loss === null}
									onClick={() => edit({ op: "replace", uci: mode.uci })}
								>
									Use {san(mode.uci)}
								</Button>
								<Button
									variant="ghost"
									onClick={() => setMode({ name: "closed" })}
								>
									Cancel
								</Button>
							</div>
						</div>
					) : null}
				</section>
			),
		});
	}

	if (mode.name === "closed")
		return children({
			buttons: (
				<div className="flex flex-wrap gap-1" data-testid="edit-sheet">
					<Button
						variant="ghost"
						size="sm"
						className="text-club"
						data-testid="edit-add-reply"
						onClick={() => setMode({ name: "add" })}
					>
						Add a reply
					</Button>
					{replies.map((r) => (
						<Button
							key={r.uci}
							variant="ghost"
							size="sm"
							data-testid={`reply-remove-${r.uci}`}
							onClick={() => setMode({ name: "remove", uci: r.uci })}
						>
							Remove {r.san}
						</Button>
					))}
				</div>
			),
			panel: null,
		});
	return children({
		buttons: null,
		panel: (
			<section className="flex flex-col gap-2" data-testid="edit-sheet">
				{mode.name === "add" ? (
					<MovePicker
						title="Prepare for the reply"
						fen={fen}
						exclude={replies.map((r) => r.uci)}
						onPick={(uci) => edit({ op: "add_reply", uci })}
						onCancel={() => setMode({ name: "closed" })}
					/>
				) : null}
				{mode.name === "remove"
					? (() => {
							const reply = replies.find((r) => r.uci === mode.uci);
							return (
								<div className="flex flex-col gap-2" data-testid="edit-remove">
									<p>
										Remove{" "}
										<span className="font-semibold">{san(mode.uci)}</span> and
										every move below it?
									</p>
									<div className="flex gap-2">
										<Button
											variant="destructive"
											data-testid="edit-remove-confirm"
											onClick={() =>
												// A reply the Player added is undone; any other is removed.
												edit({
													op:
														reply?.source === "edit" ? "reset" : "remove_reply",
													uci: mode.uci,
												})
											}
										>
											Remove
										</Button>
										<Button
											variant="ghost"
											onClick={() => setMode({ name: "closed" })}
										>
											Cancel
										</Button>
									</div>
								</div>
							);
						})()
					: null}
			</section>
		),
	});
}

function PencilIcon() {
	return (
		<svg
			aria-hidden="true"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" />
		</svg>
	);
}

/** Every legal move but `exclude`, in SAN, as buttons a thumb can hit. */
function MovePicker({
	title,
	fen,
	exclude,
	onPick,
	onCancel,
}: {
	title: string;
	fen: string;
	exclude: readonly string[];
	onPick: (uci: string) => void;
	onCancel: () => void;
}) {
	const key = fen.split(" ").slice(0, 4).join(" ");
	const moves = legalMoves(key)
		.filter((uci) => !exclude.includes(uci))
		.map((uci) => ({ uci, san: uciToSan(fen, [uci])[0] ?? uci }))
		.sort((a, b) => a.san.localeCompare(b.san));
	return (
		<div className="flex flex-col gap-2" data-testid="move-picker">
			<p className="text-sm text-ink-soft">{title}</p>
			<div className="grid grid-cols-4 gap-1.5">
				{moves.map((m) => (
					<Button
						key={m.uci}
						variant="outline"
						size="sm"
						data-testid={`pick-${m.uci}`}
						onClick={() => onPick(m.uci)}
					>
						{m.san}
					</Button>
				))}
			</div>
			<Button variant="ghost" className="self-start" onClick={onCancel}>
				Cancel
			</Button>
		</div>
	);
}
