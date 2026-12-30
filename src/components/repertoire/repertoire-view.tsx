/**
 * The Repertoire page body (spec 003): a White and a Black tree (US1.1)
 * and the whole tree as an outline, folded by default, above the open
 * position with its opening, stats, main line and edit sheet; notes for an
 * empty colour, a Repertoire not built yet and an explorer that is
 * unavailable. One screen (003 `opening-info.fits-screen`).
 */
import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";

import { BoardSkeleton, PanelSkeleton } from "#/components/shell/skeletons";
import { openingDrills } from "#/domain/repertoire-edits";
import type { EffectiveTree, PositionKey } from "#/domain/repertoire-types";
import type { Colour } from "#/domain/types";
import { isEmpty, outline, positionInfo } from "./position";
import { PositionView } from "./position-view";
import { useOpenings, useRepertoire } from "./use-repertoire";

const COLOURS: readonly Colour[] = ["white", "black"];
const LABEL: Record<Colour, string> = { white: "White", black: "Black" };

export function RepertoireView({
	colour,
	positionKey,
}: {
	colour: Colour;
	positionKey: PositionKey;
}) {
	const repertoire = useRepertoire();
	const openings = useOpenings();
	const [outlineOpen, setOutlineOpen] = useState(false);
	const { view, trees } = repertoire;
	if (repertoire.query.isError)
		return <p role="alert">Could not load your Repertoire.</p>;
	if (!view || !trees)
		return (
			<div className="flex flex-col gap-3" data-testid="repertoire-loading">
				<div className="h-11 w-2/3 animate-pulse rounded-md bg-muted" />
				<BoardSkeleton className="mx-auto max-w-[min(100%,calc(100dvh-24rem))]" />
				<PanelSkeleton lines={3} />
			</div>
		);
	if (view.data.bases.length === 0)
		return (
			<p className="text-ink-soft" data-testid="repertoire-not-built">
				{view.backfillDone
					? "Your Repertoire is being built from your Games. It shows here in a few minutes."
					: "Your Repertoire is built from your Games once they are imported and analysed."}
			</p>
		);
	const explorerUnavailable = view.data.bases.some(
		(b) => b.explorer === "unavailable",
	);
	const tree = trees[colour];
	return (
		<>
			<div className="flex shrink-0 flex-wrap items-center gap-x-1 gap-y-1">
				<nav className="flex gap-1.5" aria-label="Repertoire colour">
					{COLOURS.map((c) => (
						<ColourTab
							key={c}
							colour={c}
							tree={trees[c]}
							active={c === colour}
						/>
					))}
				</nav>
				{isEmpty(tree) ? null : (
					<>
						<Link
							to="/repertoire"
							search={{ colour }}
							className="ml-auto inline-flex min-h-11 items-center px-1 text-sm text-club underline underline-offset-4"
							data-testid="repertoire-start"
						>
							Start
						</Link>
						<button
							type="button"
							aria-expanded={outlineOpen}
							aria-controls="repertoire-outline"
							onClick={() => setOutlineOpen((o) => !o)}
							className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm text-club aria-expanded:bg-tint"
							data-testid="repertoire-outline-toggle"
						>
							<svg
								aria-hidden="true"
								width="18"
								height="18"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								strokeWidth="1.85"
								strokeLinecap="round"
								strokeLinejoin="round"
							>
								<path d="M5 4v16M5 8h6M11 8v8h8M11 12h6" />
							</svg>
							Tree
						</button>
					</>
				)}
			</div>
			{explorerUnavailable ? (
				<p
					className="shrink-0 text-xs text-ink-soft"
					data-testid="explorer-unavailable"
				>
					The lichess opening explorer is unavailable: replies common at your
					level are added on a later rebuild.
				</p>
			) : null}
			{repertoire.saveFailed ? (
				<p role="alert" className="shrink-0 text-sm text-loss">
					An edit could not be saved on this device, so it was not made. Make it
					again.
				</p>
			) : null}
			{isEmpty(tree) ? (
				<p className="text-ink-soft" data-testid="repertoire-empty">
					No Repertoire for {LABEL[colour]} yet: fewer than 2 of your Games as{" "}
					{LABEL[colour]} reached the same position.
				</p>
			) : (
				<>
					{outlineOpen ? <Outline tree={tree} at={positionKey} /> : null}
					<PositionView
						colour={colour}
						tree={tree}
						position={positionInfo(tree, positionKey)}
						openings={openings}
						onEdit={repertoire.edit}
					/>
				</>
			)}
		</>
	);
}

function ColourTab({
	colour,
	tree,
	active,
}: {
	colour: Colour;
	tree: EffectiveTree;
	active: boolean;
}) {
	const drills = useMemo(() => openingDrills(tree).length, [tree]);
	return (
		<Link
			to="/repertoire"
			search={{ colour }}
			aria-current={active ? "page" : undefined}
			className={`inline-flex min-h-11 items-center rounded-lg px-3 text-sm ${active ? "bg-club font-semibold text-on-club" : "bg-well"}`}
			data-testid={`repertoire-tree-${colour}`}
			data-positions={Object.keys(tree.nodes).length}
			data-drills={drills}
		>
			{LABEL[colour]}{" "}
			{/* The count alone shows, so the row of tabs, Start and Tree fits 390 px. */}
			<span className={`num ml-1 ${active ? "" : "text-ink-soft"}`}>
				{drills}
				<span className="sr-only"> {drills === 1 ? "move" : "moves"}</span>
			</span>
		</Link>
	);
}

/** The whole tree, shown by its toggle; it scrolls inside, and the board shrinks to fit. */
function Outline({ tree, at }: { tree: EffectiveTree; at: PositionKey }) {
	const rows = useMemo(() => outline(tree), [tree]);
	return (
		<div
			id="repertoire-outline"
			className="shrink-0 text-sm"
			data-testid="repertoire-outline"
		>
			<ol className="flex max-h-[30dvh] flex-col overflow-y-auto overscroll-contain border-y border-rule py-1">
				{rows.map((row) => (
					<li
						key={`${row.key}/${row.uci}`}
						style={{ paddingLeft: `${Math.min(row.depth, 12) * 0.5}rem` }}
						data-testid="outline-row"
						data-by={row.by}
					>
						<Link
							to="/repertoire"
							search={{ colour: tree.colour, key: row.key }}
							className={`flex min-h-11 items-center ${row.by === "player" ? "font-semibold" : "text-ink-soft"} ${row.key === at ? "underline" : ""}`}
						>
							{row.label}
						</Link>
					</li>
				))}
			</ol>
		</div>
	);
}
