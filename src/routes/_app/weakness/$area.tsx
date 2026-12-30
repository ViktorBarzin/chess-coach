import { createFileRoute, Link, notFound } from "@tanstack/react-router";

import { Page, ScrollPanel } from "#/components/app-shell";
import {
	CANDIDATE_LABEL,
	CANDIDATE_MEANING,
	isCandidate,
} from "#/components/labels";
import { MistakeCard } from "#/components/mistake-card";
import { BoardSkeleton, PanelSkeleton } from "#/components/shell/skeletons";
import { useMistakes } from "#/components/use-coach";
import type { Candidate } from "#/domain/types";

/**
 * The Mistakes behind one Weakness Area (`weakness.visible`). The list,
 * hundreds of Mistakes for a 300-Game Backfill, scrolls inside its own
 * panel; the page stays one screen (002 `layout.no-scroll`).
 */
export const Route = createFileRoute("/_app/weakness/$area")({
	params: {
		parse: ({ area }) => {
			if (!isCandidate(area)) throw notFound();
			return { area };
		},
		stringify: ({ area }) => ({ area }),
	},
	component: AreaPage,
});

function AreaPage() {
	const { area } = Route.useParams();
	return (
		<Page title={CANDIDATE_LABEL[area]} needsAccount scroll={false}>
			<Mistakes area={area} />
		</Page>
	);
}

function Mistakes({ area }: { area: Candidate }) {
	const mistakes = useMistakes(area);
	return (
		<>
			<div className="flex shrink-0 flex-col gap-1">
				<p className="text-sm text-ink-soft">{CANDIDATE_MEANING[area]}</p>
				<div className="flex items-center justify-between gap-3">
					<Link
						to="/weakness"
						className="inline-flex min-h-11 items-center text-sm underline underline-offset-4"
					>
						All Weakness Areas
					</Link>
					{mistakes.data && mistakes.data.length > 0 ? (
						<p
							className="num text-sm text-ink-soft"
							data-testid="mistake-count"
						>
							{mistakes.data.length}{" "}
							{mistakes.data.length === 1 ? "Mistake" : "Mistakes"}, newest
							first
						</p>
					) : null}
				</div>
			</div>
			{mistakes.isPending ? (
				<div className="flex flex-col gap-3">
					<BoardSkeleton className="mx-auto max-w-[min(100%,22rem)]" />
					<PanelSkeleton lines={3} />
				</div>
			) : mistakes.isError ? (
				<p role="alert">Could not load the Mistakes.</p>
			) : mistakes.data.length === 0 ? (
				<p data-testid="no-mistakes">No Mistakes in this area yet.</p>
			) : (
				<ScrollPanel
					testId="mistake-list"
					className="-mx-4 flex flex-col gap-6 border-t border-rule px-4 pt-1"
				>
					{mistakes.data.map((m) => (
						<MistakeCard key={`${m.gameId}:${m.ply}`} mistake={m} />
					))}
				</ScrollPanel>
			)}
		</>
	);
}
