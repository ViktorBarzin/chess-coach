import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";

import type { GameReportView } from "#/client/replica/views";
import { NeedsAccount, Page, useCurrentMe } from "#/components/app-shell";
import { formatPoints, moveNumber, uciToSan } from "#/components/format";
import { GameStepper } from "#/components/games/game-stepper";
import {
	gameDate,
	RESULT_TEXT,
	stateText,
	timeControlText,
} from "#/components/games/status";
import { useCheckStatus, useGameReport } from "#/components/games/use-games";
import { WeaknessSummary } from "#/components/games/weakness-summary";
import { CANDIDATE_LABEL } from "#/components/labels";
import { BoardSkeleton, PanelSkeleton } from "#/components/shell/skeletons";
import { Tabs } from "#/components/shell/tabs";

/**
 * The Game Report (005 US3), path /games/<id>: the Game on a board the
 * Player steps through, its Mistakes, and what it cost per Weakness Area.
 * Built on the device from the Game's bundle (`offline.reports`), so it
 * fills in without a reload when the Analysis arrives (`report.pending`).
 * One screen: the board takes the height left, and the Mistakes and the
 * areas share tabs that scroll inside (`outcome.report-one-screen`).
 */
export const Route = createFileRoute("/_app/games/$gameId/")({
	component: ReportPage,
});

function ReportPage() {
	const me = useCurrentMe();
	const { gameId } = Route.useParams();
	return (
		<Page title="Game Report" scroll={false}>
			{me.account ? (
				<ReportBody key={gameId} gameId={gameId} />
			) : (
				<NeedsAccount />
			)}
		</Page>
	);
}

function ReportBody({ gameId }: { gameId: string }) {
	const report = useGameReport(gameId);
	const eta = useCheckStatus(true).data?.eta[gameId];
	const [ply, setPly] = useState<number | null>(null);
	if (report.isPending)
		return (
			<>
				<PanelSkeleton lines={2} />
				<BoardSkeleton className="mx-auto max-w-[min(100%,calc(100dvh-26rem))]" />
			</>
		);
	if (report.isError)
		return <p role="alert">Could not load this Game Report.</p>;
	const view = report.data;
	if (!view)
		return (
			<section className="flex flex-col gap-3" data-testid="report-missing">
				<p>This Game is not one of the Games of your Linked Account.</p>
				<Link to="/" className="font-medium underline underline-offset-4">
					Your Games
				</Link>
			</section>
		);
	const first = view.moves === null ? (view.mistakes[0]?.ply ?? 0) : 0;
	const at = ply ?? first;
	return (
		<div
			className="flex min-h-0 flex-1 flex-col gap-2"
			data-testid="report"
			data-game={view.row.gameId}
			data-state={view.row.state}
		>
			<ReportHeader view={view} eta={eta} />
			<GameStepper report={view} ply={at} onPly={setPly} />
			<Tabs
				label="Game Report"
				className="h-[13.5rem] flex-none"
				panelClassName="flex flex-col gap-3"
				items={[
					{
						key: "mistakes",
						label:
							view.row.state === "analysed"
								? `Mistakes (${view.mistakes.length})`
								: "Mistakes",
						content: (
							<MistakesTab view={view} eta={eta} at={at} onPly={setPly} />
						),
					},
					{
						key: "areas",
						label: "Areas",
						content: view.weakness ? (
							<WeaknessSummary weakness={view.weakness} />
						) : (
							<p className="text-sm text-ink-soft">
								The areas fill in once the Game is Analysed.
							</p>
						),
					},
				]}
			/>
		</div>
	);
}

function ReportHeader({
	view,
	eta,
}: {
	view: GameReportView;
	eta: number | undefined;
}) {
	const { row } = view;
	return (
		<div className="flex shrink-0 flex-col gap-0.5 text-sm">
			<div className="flex min-w-0 gap-1">
				<p className="min-w-0 truncate">
					<span className="font-semibold">{RESULT_TEXT[row.result]}</span> vs{" "}
					{row.opponent} <span className="num">({row.opponentRating})</span>,{" "}
					<span className="num">
						{timeControlText(row.timeControl)} {row.timeClass},{" "}
						{gameDate(row.endTime)}
					</span>
					,
				</p>
				<a
					href={view.url}
					target="_blank"
					rel="noreferrer"
					className="shrink-0 whitespace-nowrap underline underline-offset-4"
				>
					on chess.com
				</a>
			</div>
			<p
				className="truncate text-ink-soft"
				data-testid="report-state"
				data-state={row.state}
			>
				{row.state === "analysed"
					? view.quick
						? "Quick analysis: it can miss some Mistakes."
						: "Analysed."
					: `${stateText(row.state, 0, eta)}.`}
			</p>
		</div>
	);
}

function MistakesTab({
	view,
	eta,
	at,
	onPly,
}: {
	view: GameReportView;
	eta: number | undefined;
	at: number;
	onPly: (ply: number) => void;
}) {
	const { row } = view;
	if (row.state === "failed")
		return (
			<p className="text-sm" data-testid="report-failed">
				The Analysis of this Game failed, so it has no Mistakes to show.
			</p>
		);
	if (row.state !== "analysed")
		return (
			<p className="text-sm" data-testid="report-pending">
				{row.state === "waiting" ? "Waiting for the engine" : "Being Analysed"}
				{eta === undefined ? "" : `, about ${Math.max(1, eta)} min left`}. The
				Mistakes fill in when the Analysis finishes.
			</p>
		);
	if (view.mistakes.length === 0)
		return (
			<p className="text-sm" data-testid="report-no-mistakes">
				No Mistakes in this Game: no move of yours lost 10 points of win chance
				or more.
			</p>
		);
	return (
		<>
			{view.trainIds.length > 0 ? (
				<Link
					to="/games/$gameId/train"
					params={{ gameId: row.gameId }}
					className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl bg-club px-5 font-semibold text-on-club"
					data-testid="report-train"
				>
					Train this Game ({view.trainIds.length})
				</Link>
			) : null}
			{view.later > 0 ? (
				<p className="text-sm text-ink-soft" data-testid="report-later">
					{view.later} more {view.later === 1 ? "Drill comes" : "Drills come"}{" "}
					later, once{" "}
					{view.later === 1 ? "its checks finish" : "their checks finish"}.
				</p>
			) : null}
			<ol className="flex flex-col divide-y divide-rule">
				{view.mistakes.map((m) => {
					const [played] = uciToSan(m.fen, [m.played]);
					return (
						<li key={m.ply}>
							<button
								type="button"
								className="flex min-h-11 w-full items-center justify-between gap-3 text-left text-sm aria-pressed:font-semibold"
								aria-pressed={m.ply === at}
								data-testid="report-mistake-item"
								data-ply={m.ply}
								onClick={() => onPly(m.ply)}
							>
								<span className="num">
									{moveNumber(m.fen)} {played ?? m.played}?
								</span>
								<span className="text-ink-soft">{CANDIDATE_LABEL[m.area]}</span>
								<span className="num text-loss">-{formatPoints(m.loss)}</span>
							</button>
						</li>
					);
				})}
			</ol>
		</>
	);
}
