import { createFileRoute, Link } from "@tanstack/react-router";

import { Page } from "#/components/app-shell";
import { AreaWeeks } from "#/components/charts/area-weeks";
import { RatingChart } from "#/components/charts/rating-chart";
import { PanelSkeleton } from "#/components/shell/skeletons";
import { Tabs } from "#/components/shell/tabs";
import { useProgress } from "#/components/use-coach";

/**
 * Ratings after each Game (`progress.rating-history`), each area's cost per
 * week (`progress.area-history`) and the target ratings
 * (`progress.target-rating`), in two tabs so the page stays one screen
 * (002 `layout.no-scroll`).
 */
export const Route = createFileRoute("/_app/progress")({
	component: ProgressPage,
});

function ProgressPage() {
	return (
		<Page title="Progress" needsAccount scroll={false}>
			<ProgressBody />
		</Page>
	);
}

function ProgressBody() {
	const progress = useProgress();
	if (progress.isPending) return <PanelSkeleton lines={10} />;
	if (progress.isError) return <p role="alert">Could not load Progress.</p>;
	const view = progress.data;
	const points = (tc: "blitz" | "rapid") =>
		view.ratings.find((r) => r.timeClass === tc)?.points ?? [];
	return (
		<Tabs
			label="Progress"
			testId="progress-tabs"
			items={[
				{
					key: "ratings",
					label: "Ratings",
					content: (
						<section className="flex flex-col gap-4 pt-1">
							<h2 className="sr-only">chess.com rating</h2>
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
								className="inline-flex min-h-11 items-center self-start text-sm underline underline-offset-4"
							>
								{view.targets.blitz === null && view.targets.rapid === null
									? "Set a target rating"
									: "Change target ratings"}
							</Link>
						</section>
					),
				},
				{
					key: "areas",
					label: "Areas by week",
					content: (
						<section className="flex flex-col gap-3 pt-1">
							<h2 className="sr-only">Weakness Areas by week</h2>
							<AreaWeeks weeks={view.areaWeeks} />
						</section>
					),
				},
			]}
		/>
	);
}
