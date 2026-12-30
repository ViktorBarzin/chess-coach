import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";

import {
	DrillFrame,
	type FrameView,
	useDrillPlayer,
} from "#/client/drill-player";
import { gameTrainingOf } from "#/client/replica/views";
import { useSync } from "#/client/sync/runtime";
import { NeedsAccount, Page, useCurrentMe } from "#/components/app-shell";
import { LastSync, useReplicaQuery } from "#/components/replica";
import { ControlsSkeleton } from "#/components/shell/skeletons";
import type { AnswerPayload } from "#/domain/training-types";
import { queryKeys } from "#/lib/query-keys";
import type { MistakeDrillView } from "#/lib/views";

/**
 * "Train this Game" (005 US4), path /games/<id>/train: the Game's ready
 * Mistake Drills, due or not, one after another in move order
 * (`train.game`), in the Drill player of 002 with no Focus rule: no wait,
 * no clock, no play-out (`train.plain`). Each Answer is a log entry like
 * any other, so the Drill's next date follows from it
 * (`train.answers-count`), and it works offline (`offline.reports`). The
 * last Review's Next goes back to the report (`train.returns`).
 */
export const Route = createFileRoute("/_app/games/$gameId/train")({
	component: TrainPage,
});

function TrainPage() {
	const me = useCurrentMe();
	const { gameId } = Route.useParams();
	if (!me.account)
		return (
			<Page title="Train this Game">
				<NeedsAccount />
			</Page>
		);
	return <TrainGame gameId={gameId} />;
}

function TrainGame({ gameId }: { gameId: string }) {
	const navigate = useNavigate();
	const { append } = useSync();
	const training = useReplicaQuery([...queryKeys.games, "train", gameId], (s) =>
		gameTrainingOf(s, gameId),
	);
	// The Drills are fixed when the page opens: an Answer re-reads the
	// replica, and the list must not move under the Player.
	const [drills, setDrills] = useState<MistakeDrillView[] | null>(null);
	useEffect(() => {
		if (drills === null && training.data) setDrills(training.data.drills);
	}, [drills, training.data]);
	const [at, setAt] = useState(0);
	const [save, setSave] = useState<"saving" | "saved" | "failed" | null>(null);
	const current = drills?.[at] ?? null;
	const total = drills?.length ?? 0;

	const onAnswer = useCallback(
		(answer: AnswerPayload) => {
			setSave("saving");
			append("answer", answer).then(
				() => setSave("saved"),
				(error: unknown) => {
					console.error("train: an Answer was not stored", error);
					setSave("failed");
				},
			);
		},
		[append],
	);
	const onNext = useCallback(() => {
		setSave(null);
		if (at + 1 < total) setAt(at + 1);
		else void navigate({ to: "/games/$gameId", params: { gameId } });
	}, [at, total, navigate, gameId]);

	const frame = useDrillPlayer(
		current && training.data
			? {
					key: `${current.id}#${at}`,
					drill: { kind: "mistake", id: current.id, mistake: current },
					focus: null,
					winningLine: training.data.winningLine,
					onAnswer,
					onNext,
				}
			: null,
	);

	if (training.isError)
		return (
			<Page title="Train this Game">
				<p role="alert">Could not load this Game's Drills.</p>
			</Page>
		);
	if (training.data === null || (drills !== null && total === 0))
		return (
			<Page title="Train this Game">
				<p data-testid="train-empty">This Game has no Drills ready to train.</p>
				<Link
					to="/games/$gameId"
					params={{ gameId }}
					className="font-medium underline underline-offset-4"
				>
					Back to the Game Report
				</Link>
			</Page>
		);
	const view: FrameView = frame ?? {
		key: "train",
		testId: "drill-player",
		board: null,
		prompt: null,
		row: <ControlsSkeleton />,
	};
	return (
		<div
			className="flex h-full min-h-0 flex-col gap-2 px-4 pt-1 pb-2"
			data-testid="train-page"
		>
			<section
				className="flex min-h-0 flex-1 flex-col"
				data-testid="session-current"
				data-drill-id={current?.id}
				data-reason="game"
			>
				<div className="flex h-11 shrink-0 items-center gap-2">
					<Link
						to="/games/$gameId"
						params={{ gameId }}
						className="shrink-0 text-[17px] font-semibold tracking-tight underline decoration-rule underline-offset-4"
					>
						Train this Game
					</Link>
					<div className="min-w-0 flex-1 truncate text-right text-xs">
						{save === "failed" ? (
							<span role="alert" className="text-loss">
								Not saved
							</span>
						) : save === "saved" ? (
							<span className="text-ink-soft" data-testid="answer-saved">
								Saved
							</span>
						) : (
							<LastSync />
						)}
					</div>
					<p
						className="num shrink-0 text-sm text-ink-soft"
						data-testid="train-count"
					>
						{total > 0 ? `Drill ${at + 1} of ${total}` : ""}
					</p>
				</div>
				<DrillFrame view={view} />
			</section>
		</div>
	);
}
