import type { BackfillView } from "#/lib/views";
import { formatEta } from "./format";

/**
 * The Backfill's progress (`backfill.progress-visible`): one bar, Analysed
 * Games filled solid over imported Games filled light, out of the total.
 */
export function BackfillPanel({ view }: { view: BackfillView }) {
	if (view.noGames)
		return (
			<section className="rounded-md border border-rule bg-well p-4">
				<p data-testid="backfill-no-games">
					No blitz or rapid Games yet. Mistake Drills will appear after your
					first blitz or rapid Game on chess.com.
				</p>
			</section>
		);
	if (view.state === "none") return null;
	const total = view.total ?? view.imported;
	const pct = (n: number) => (total > 0 ? `${(100 * n) / total}%` : "0%");
	const eta = formatEta(view.etaSeconds);
	return (
		<section
			className="flex flex-col gap-3"
			aria-labelledby="backfill-heading"
			data-testid="backfill"
			data-state={view.state}
		>
			<h2 id="backfill-heading" className="text-lg">
				{view.state === "done"
					? "Your Games are analysed"
					: "Analysing your Games"}
			</h2>
			<div
				role="progressbar"
				aria-label="Games analysed"
				aria-valuemin={0}
				aria-valuemax={total}
				aria-valuenow={view.analysed}
				className="relative h-3 overflow-hidden rounded-sm bg-well"
			>
				<div
					className="absolute inset-y-0 left-0 bg-board-dark/35"
					style={{ width: pct(view.imported) }}
				/>
				<div
					className="absolute inset-y-0 left-0 bg-board-dark transition-[width] duration-500"
					style={{ width: pct(view.analysed) }}
				/>
			</div>
			<dl className="num grid grid-cols-3 gap-2 text-sm">
				<div>
					<dt className="text-ink-soft">Imported</dt>
					<dd className="text-base" data-testid="backfill-imported">
						{view.imported}
					</dd>
				</div>
				<div>
					<dt className="text-ink-soft">Analysed</dt>
					<dd className="text-base" data-testid="backfill-analysed">
						{view.analysed}
					</dd>
				</div>
				<div>
					<dt className="text-ink-soft">Of</dt>
					<dd className="text-base" data-testid="backfill-total">
						{view.total ?? "counting"}
					</dd>
				</div>
			</dl>
			{view.state === "running" && eta ? (
				<p className="text-sm text-ink-soft">
					Time left: <span data-testid="backfill-eta">{eta}</span>
				</p>
			) : null}
			{view.failed > 0 ? (
				<p className="text-sm text-ink-soft">
					{view.failed} {view.failed === 1 ? "Game" : "Games"} could not be
					analysed and were skipped.
				</p>
			) : null}
			{view.delayedUntil ? (
				<output className="text-sm text-loss">
					chess.com is not answering, retrying.
				</output>
			) : null}
		</section>
	);
}
