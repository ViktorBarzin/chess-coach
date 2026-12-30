/**
 * The Player's recent Games (005 US2): from the device's replica, newest
 * first, 20 at a time (`list.recent`), in a panel that scrolls inside so
 * the home page stays one screen (`list.fits-screen`). A row changes as the
 * replica pulls its Game's new state (`list.live`); its minutes left come
 * from the status line's query while online.
 */
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import type { GameRowView } from "#/client/replica/views";
import { cn } from "#/lib/utils";
import { PanelSkeleton } from "../shell/skeletons";
import { gameDate, RESULT_TEXT, stateText, timeControlText } from "./status";
import { GAME_PAGE, useCheckStatus, useGameList } from "./use-games";

export function GameList() {
	const [limit, setLimit] = useState(GAME_PAGE);
	const list = useGameList(limit);
	const eta = useCheckStatus(true).data?.eta ?? {};
	if (list.isPending)
		return (
			<div className="min-h-0 flex-1">
				<PanelSkeleton lines={4} />
			</div>
		);
	if (list.isError || !list.data)
		return <p role="alert">Could not load your Games.</p>;
	const { rows, total } = list.data;
	return (
		<section
			aria-label="Your recent Games"
			className="flex min-h-32 flex-1 flex-col"
		>
			<div
				className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-y border-rule"
				data-testid="game-list"
				data-total={total}
			>
				{rows.length === 0 ? (
					<p
						className="py-3 text-sm text-ink-soft"
						data-testid="game-list-empty"
					>
						No Games imported yet.
					</p>
				) : (
					<ul className="flex flex-col divide-y divide-rule">
						{rows.map((row) => (
							<li key={row.gameId}>
								<GameRow row={row} eta={eta[row.gameId]} />
							</li>
						))}
					</ul>
				)}
				{rows.length < total ? (
					<button
						type="button"
						className="h-11 w-full text-sm font-medium underline underline-offset-4"
						data-testid="game-list-more"
						onClick={() => setLimit((n) => n + GAME_PAGE)}
					>
						Show more
					</button>
				) : null}
			</div>
		</section>
	);
}

function GameRow({ row, eta }: { row: GameRowView; eta: number | undefined }) {
	return (
		<Link
			to="/games/$gameId"
			params={{ gameId: row.gameId }}
			className="flex min-h-14 items-center justify-between gap-3 py-2"
			data-testid="game-row"
			data-game={row.gameId}
			data-state={row.state}
		>
			<span className="flex min-w-0 flex-col">
				<span className="truncate font-medium">
					<span
						className={cn(
							row.result === "win" && "text-gain",
							row.result === "loss" && "text-loss",
						)}
						data-testid="game-row-result"
					>
						{RESULT_TEXT[row.result]}
					</span>{" "}
					vs {row.opponent}{" "}
					<span className="num text-ink-soft">({row.opponentRating})</span>
				</span>
				<span className="num text-xs text-ink-soft">
					{timeControlText(row.timeControl)} {row.timeClass},{" "}
					{gameDate(row.endTime)}
				</span>
			</span>
			<span
				className={cn(
					"num shrink-0 text-right text-sm",
					row.state === "analysed" ? "text-ink" : "text-ink-soft",
					row.state === "failed" && "text-loss",
				)}
				data-testid="game-row-state"
			>
				{stateText(row.state, row.mistakes, eta)}
			</span>
		</Link>
	);
}
