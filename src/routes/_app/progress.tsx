import { createFileRoute, Link } from "@tanstack/react-router";

import { Page } from "#/components/app-shell";
import { AreaWeeks } from "#/components/charts/area-weeks";
import { RatingChart } from "#/components/charts/rating-chart";
import { useProgress } from "#/components/use-coach";

/**
 * Ratings after each Game (`progress.rating-history`), each area's cost per
 * week (`progress.area-history`) and the target ratings
 * (`progress.target-rating`).
 */
export const Route = createFileRoute("/_app/progress")({
	component: ProgressPage,
});

function ProgressPage() {
	return (
		<Page title="Progress" needsAccount>
			<ProgressBody />
		</Page>
	);
}

function ProgressBody() {
	const progress = useProgress();
	if (progress.isPending) return <p className="text-ink-soft">Loading...</p>;
	if (progress.isError) return <p role="alert">Could not load Progress.</p>;
	const view = progress.data;
	const points = (tc: "blitz" | "rapid") =>
		view.ratings.find((r) => r.timeClass === tc)?.points ?? [];
	return (
		<>
			<section className="flex flex-col gap-6">
				<h2 className="text-lg">chess.com rating</h2>
				<RatingChart
					timeClass="blitz"
					points={points("blitz")}
					target={view.targets.blitz}
				/>
				<RatingChart
					timeClass="rapid"
					points={points("rapid")}
					target={view.targets.rapid}
				/>
				<Link
					to="/settings"
					hash="targets"
					className="self-start text-sm underline underline-offset-4"
				>
					{view.targets.blitz === null && view.targets.rapid === null
						? "Set a target rating"
						: "Change target ratings"}
				</Link>
			</section>
			<section className="flex flex-col gap-3">
				<h2 className="text-lg">Weakness Areas by week</h2>
				<AreaWeeks weeks={view.areaWeeks} />
			</section>
		</>
	);
}
