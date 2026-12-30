import { createFileRoute, Link } from "@tanstack/react-router";

import { Page } from "#/components/app-shell";
import { CostBars } from "#/components/cost-bars";
import { formatPoints } from "#/components/format";
import { PanelSkeleton } from "#/components/shell/skeletons";
import { useWeakness } from "#/components/use-coach";

/**
 * Each Weakness Area's cost over the last 100 Analysed Games, the Game
 * count, and a way to the Mistakes behind it (`weakness.visible`).
 */
export const Route = createFileRoute("/_app/weakness/")({
	component: WeaknessPage,
});

function WeaknessPage() {
	return (
		<Page title="Weakness Areas" needsAccount>
			<WeaknessBody />
		</Page>
	);
}

function WeaknessBody() {
	const weakness = useWeakness();
	if (weakness.isPending) return <PanelSkeleton lines={8} />;
	if (weakness.isError)
		return <p role="alert">Could not load Weakness Areas.</p>;
	const view = weakness.data;
	if (view.games === 0)
		return (
			<p data-testid="weakness-empty">
				No Analysed Games yet. Costs appear as your Games are analysed.
			</p>
		);
	const t = view.thresholds;
	return (
		<>
			<p className="text-sm text-ink-soft" data-testid="weakness-games">
				Points of win chance each area cost you per Game, over your last{" "}
				<span className="num">{view.games}</span> Analysed{" "}
				{view.games === 1 ? "Game" : "Games"}. Tap an area to see its Mistakes.
			</p>
			<CostBars
				costs={view.areas}
				link={(candidate, children) => (
					<Link
						to="/weakness/$area"
						params={{ area: candidate }}
						className="-my-2.5 inline-flex min-h-11 items-center underline decoration-rule underline-offset-4"
					>
						{children}
					</Link>
				)}
			/>
			<p className="text-xs text-ink-soft">
				Rushed: under {t.rushedS.blitz} s in blitz or {t.rushedS.rapid} s in
				rapid with more than half the clock left. Time Trouble: under{" "}
				{Math.round(t.timeTroubleShare * 100)}% of the clock left. Winning
				position: {formatPoints(t.winningLine)}% win chance or more.
			</p>
		</>
	);
}
