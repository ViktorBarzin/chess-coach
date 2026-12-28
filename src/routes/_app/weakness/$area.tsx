import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, notFound } from "@tanstack/react-router";

import { app } from "#/app.config";
import { Page } from "#/components/app-shell";
import {
	CANDIDATE_LABEL,
	CANDIDATE_MEANING,
	isCandidate,
} from "#/components/labels";
import { MistakeCard } from "#/components/mistake-card";
import { useRealtimeOn } from "#/components/realtime-context";
import type { Candidate } from "#/domain/types";
import { queryKeys } from "#/lib/query-keys";
import { getMistakes } from "#/server/coach.functions";

/** The Mistakes behind one Weakness Area (`weakness.visible`). */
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
		<Page title={CANDIDATE_LABEL[area]} needsAccount>
			<Mistakes area={area} />
		</Page>
	);
}

function Mistakes({ area }: { area: Candidate }) {
	const realtime = useRealtimeOn();
	const mistakes = useQuery({
		queryKey: [...queryKeys.mistakes, area],
		queryFn: () => getMistakes({ data: { area } }),
		refetchInterval: realtime ? false : app.pollMs,
	});
	return (
		<>
			<p className="text-ink-soft">{CANDIDATE_MEANING[area]}</p>
			<Link
				to="/weakness"
				className="self-start text-sm underline underline-offset-4"
			>
				All Weakness Areas
			</Link>
			{mistakes.isPending ? (
				<p className="text-ink-soft">Loading...</p>
			) : mistakes.isError ? (
				<p role="alert">Could not load the Mistakes.</p>
			) : mistakes.data.length === 0 ? (
				<p data-testid="no-mistakes">No Mistakes in this area yet.</p>
			) : (
				<div className="flex flex-col gap-8">
					<p className="num text-sm text-ink-soft">
						{mistakes.data.length}{" "}
						{mistakes.data.length === 1 ? "Mistake" : "Mistakes"}, newest first.
					</p>
					{mistakes.data.map((m) => (
						<MistakeCard key={`${m.gameId}:${m.ply}`} mistake={m} />
					))}
				</div>
			)}
		</>
	);
}
