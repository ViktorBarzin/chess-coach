/**
 * The Repertoire page body (spec 003): a White and a Black tree (US1.1),
 * the open position with its opening, stats, main line and edit sheet, the whole tree as an
 * outline, and notes for an empty colour, a Repertoire not built yet and an
 * explorer that is unavailable.
 */
import { Link } from "@tanstack/react-router";
import { useMemo } from "react";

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
	const { view, trees } = repertoire;
	if (repertoire.query.isError)
		return <p role="alert">Could not load your Repertoire.</p>;
	if (!view || !trees) return <p className="text-ink-soft">Loading...</p>;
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
			<nav className="flex gap-2" aria-label="Repertoire colour">
				{COLOURS.map((c) => (
					<ColourTab key={c} colour={c} tree={trees[c]} active={c === colour} />
				))}
			</nav>
			{explorerUnavailable ? (
				<p className="text-sm text-ink-soft" data-testid="explorer-unavailable">
					Replies that opponents at your level often play are not in your
					Repertoire yet: the lichess opening explorer is unavailable. They are
					added on a later rebuild.
				</p>
			) : null}
			{repertoire.saveFailed ? (
				<p role="alert" className="text-sm text-loss">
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
					<Link
						to="/repertoire"
						search={{ colour }}
						className="self-start text-sm underline underline-offset-4"
						data-testid="repertoire-start"
					>
						Back to the first move
					</Link>
					<PositionView
						colour={colour}
						tree={tree}
						position={positionInfo(tree, positionKey)}
						openings={openings}
						onEdit={repertoire.edit}
					/>
					<Outline tree={tree} at={positionKey} />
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
			className={`rounded-md border px-3 py-1.5 text-sm ${active ? "bg-well font-semibold" : ""}`}
			data-testid={`repertoire-tree-${colour}`}
			data-positions={Object.keys(tree.nodes).length}
			data-drills={drills}
		>
			{LABEL[colour]}{" "}
			<span className="num text-ink-soft">
				{drills} {drills === 1 ? "move" : "moves"}
			</span>
		</Link>
	);
}

function Outline({ tree, at }: { tree: EffectiveTree; at: PositionKey }) {
	const rows = useMemo(() => outline(tree), [tree]);
	return (
		<details className="text-sm" data-testid="repertoire-outline">
			<summary className="cursor-pointer text-ink-soft">The whole tree</summary>
			<ol className="mt-2 flex flex-col">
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
							className={`${row.by === "player" ? "font-semibold" : "text-ink-soft"} ${row.key === at ? "underline" : ""}`}
						>
							{row.label}
						</Link>
					</li>
				))}
			</ol>
		</details>
	);
}
