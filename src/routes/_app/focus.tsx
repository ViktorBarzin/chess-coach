import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { useSync } from "#/client/sync/runtime";

import { Page } from "#/components/app-shell";
import { CostBars } from "#/components/cost-bars";
import {
	CANDIDATE_LABEL,
	CANDIDATE_MEANING,
	CANDIDATES,
} from "#/components/labels";
import { PanelSkeleton } from "#/components/shell/skeletons";
import { Tabs } from "#/components/shell/tabs";
import { useFocus } from "#/components/use-coach";
import type { Candidate } from "#/domain/types";
import { queryKeys } from "#/lib/query-keys";
import type { FocusView } from "#/lib/views";

/**
 * This week's Focus: every candidate's cost side by side
 * (`focus.explains`), the automatic pick (`focus.weekly-pick`), a picker to
 * override it until the Player switches back (`focus.override`), and the
 * Games still needed (`focus.too-few-games`). The summary stays on top;
 * the costs and the picker are two tabs below it (002 `layout.no-scroll`).
 */
export const Route = createFileRoute("/_app/focus")({
	component: FocusPage,
});

function FocusPage() {
	return (
		<Page title="Focus" needsAccount scroll={false}>
			<FocusBody />
		</Page>
	);
}

function FocusBody() {
	const focus = useFocus();
	if (focus.isPending) return <PanelSkeleton lines={8} />;
	if (focus.isError) return <p role="alert">Could not load the Focus.</p>;
	const view = focus.data;
	return (
		<>
			<div className="shrink-0">
				<Summary view={view} />
			</div>
			<Tabs
				label="Focus"
				testId="focus-tabs"
				initial={view.costs.length > 0 ? "costs" : "pick"}
				items={[
					{
						key: "costs",
						label: "Cost by area",
						disabled: view.costs.length === 0,
						content: (
							<section className="flex flex-col gap-3 pt-1">
								<h2 className="sr-only">Cost per Game, by area</h2>
								<CostBars costs={view.costs} highlight={view.effective} />
							</section>
						),
					},
					{
						key: "pick",
						label: "Pick your own",
						content: <Picker view={view} />,
					},
				]}
			/>
		</>
	);
}

function Summary({ view }: { view: FocusView }) {
	if (view.override)
		return (
			<section className="flex flex-col gap-2" data-testid="focus-summary">
				<p className="font-book text-lg">
					Your Focus is{" "}
					<strong className="text-brass" data-testid="focus-effective">
						{CANDIDATE_LABEL[view.override]}
					</strong>
					, your own pick.
				</p>
				<p className="text-sm text-ink-soft">
					It stays until you switch back to automatic.
					{view.auto
						? ` Automatic would pick ${CANDIDATE_LABEL[view.auto]}.`
						: ""}
				</p>
			</section>
		);
	if (view.state === "too_few" && view.needed === 0)
		return (
			<section className="flex flex-col gap-2" data-testid="focus-summary">
				<p className="font-book text-lg" data-testid="focus-not-yet">
					No Focus picked for this week yet.
				</p>
				<p className="text-sm text-ink-soft">
					You have {view.games} Analysed Games, enough for a pick. It is made
					when a Backfill ends and each Monday; until then you can pick your own
					below.
				</p>
			</section>
		);
	if (view.state === "too_few")
		return (
			<section className="flex flex-col gap-2" data-testid="focus-summary">
				<p className="font-book text-lg" data-testid="focus-too-few">
					No Focus yet: {view.needed} more Analysed{" "}
					{view.needed === 1 ? "Game is" : "Games are"} needed.
				</p>
				<p className="text-sm text-ink-soft">
					The Focus is picked from at least 10 Analysed Games; you have{" "}
					{view.games}.
				</p>
			</section>
		);
	return (
		<section className="flex flex-col gap-2" data-testid="focus-summary">
			<p className="font-book text-lg">
				This week's Focus is{" "}
				<strong className="text-brass" data-testid="focus-effective">
					{view.effective ? CANDIDATE_LABEL[view.effective] : "not picked"}
				</strong>
				.
			</p>
			<p className="text-sm text-ink-soft">
				It cost you the most win chance per Game over your last {view.games}{" "}
				Analysed Games
				{view.weekStart
					? `, measured for the week of ${view.weekStart.slice(0, 10)}`
					: ""}
				.
			</p>
		</section>
	);
}

function Picker({ view }: { view: FocusView }) {
	const { append } = useSync();
	const queryClient = useQueryClient();
	// A setting entry on the device (`settings.logged`), then the Focus read
	// again from the replica, so the old choice never flashes back.
	const save = useMutation({
		mutationFn: (candidate: Candidate | null) =>
			append("setting", { key: "focus_override", value: candidate }),
		networkMode: "always",
		onSuccess: () =>
			queryClient.invalidateQueries({ queryKey: queryKeys.focus }),
	});
	// The tapped choice shows at once, while it saves and the Focus reloads.
	const selected = save.isPending ? save.variables : view.override;
	return (
		<section className="flex flex-col gap-3">
			<h2 className="sr-only">Pick your own Focus</h2>
			<fieldset
				className="flex flex-col divide-y divide-rule border-y border-rule"
				disabled={save.isPending}
			>
				<legend className="sr-only">Focus</legend>
				<Choice
					checked={selected === null}
					label="Automatic"
					text="The area that cost you the most, picked each Monday."
					onPick={() => save.mutate(null)}
				/>
				{CANDIDATES.map((c) => (
					<Choice
						key={c}
						checked={selected === c}
						label={CANDIDATE_LABEL[c]}
						text={CANDIDATE_MEANING[c]}
						onPick={() => save.mutate(c)}
					/>
				))}
			</fieldset>
			{save.isError ? (
				<p role="alert" className="text-sm text-loss">
					Could not save your Focus. Try again.
				</p>
			) : null}
		</section>
	);
}

function Choice({
	checked,
	label,
	text,
	onPick,
}: {
	checked: boolean;
	label: string;
	text: string;
	onPick: () => void;
}) {
	return (
		<label className="flex min-h-11 cursor-pointer items-start gap-3 py-2.5">
			<input
				type="radio"
				name="focus"
				className="mt-1 size-4 accent-[var(--brass)]"
				checked={checked}
				onChange={onPick}
			/>
			<span className="flex flex-col">
				<span className="font-medium">{label}</span>
				<span className="text-sm text-ink-soft">{text}</span>
			</span>
		</label>
	);
}
