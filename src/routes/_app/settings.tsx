import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";

import { app } from "#/app.config";
import { Page, useCurrentMe } from "#/components/app-shell";
import { settingEntry } from "#/components/device";
import type { TimeClass } from "#/domain/types";
import { queryKeys } from "#/lib/query-keys";
import type { MeView } from "#/lib/views";
import {
	deleteAccount,
	setTargetRating,
	setTimeZone,
} from "#/server/coach.functions";

/**
 * The Player's settings: time zone (the Focus week starts on Monday 00:00
 * in it), target ratings (`progress.target-rating`) and account deletion
 * (`access.delete-account`).
 */
export const Route = createFileRoute("/_app/settings")({
	component: SettingsPage,
});

function SettingsPage() {
	const me = useCurrentMe();
	return (
		<Page title="Settings">
			<TimeZone me={me} />
			<Targets me={me} />
			<DeleteAccount />
		</Page>
	);
}

function useSaved() {
	const queryClient = useQueryClient();
	return () =>
		Promise.all(
			[queryKeys.me, queryKeys.progress, queryKeys.focus].map((queryKey) =>
				queryClient.invalidateQueries({ queryKey }),
			),
		);
}

function timeZones(current: string): string[] {
	const all = Intl.supportedValuesOf("timeZone");
	return all.includes(current) ? all : [current, ...all];
}

function TimeZone({ me }: { me: MeView }) {
	const saved = useSaved();
	const save = useMutation({
		mutationFn: (timeZone: string) =>
			setTimeZone({ data: { ...settingEntry(window.localStorage), timeZone } }),
		onSuccess: saved,
	});
	return (
		<section className="flex flex-col gap-2">
			<h2 className="text-lg">Time zone</h2>
			<label className="flex flex-col gap-1">
				<span className="text-sm text-ink-soft">
					Your weekly Focus starts on Monday at midnight here.
				</span>
				<select
					aria-label="Time zone"
					value={me.settings.timeZone}
					disabled={save.isPending}
					onChange={(e) => save.mutate(e.target.value)}
					className="h-11 rounded-md border border-rule bg-paper px-2 text-base"
				>
					{timeZones(me.settings.timeZone).map((z) => (
						<option key={z} value={z}>
							{z}
						</option>
					))}
				</select>
			</label>
			{save.isError ? (
				<p role="alert" className="text-sm text-loss">
					Could not save the time zone.
				</p>
			) : null}
		</section>
	);
}

function Targets({ me }: { me: MeView }) {
	return (
		<section id="targets" className="flex flex-col gap-3">
			<h2 className="text-lg">Target ratings</h2>
			<p className="text-sm text-ink-soft">
				Shown on your Progress charts with the distance to go.
			</p>
			<TargetRow timeClass="blitz" current={me.settings.targetRating.blitz} />
			<TargetRow timeClass="rapid" current={me.settings.targetRating.rapid} />
		</section>
	);
}

function TargetRow({
	timeClass,
	current,
}: {
	timeClass: TimeClass;
	current: number | null;
}) {
	const saved = useSaved();
	const [draft, setDraft] = useState(current === null ? "" : String(current));
	const save = useMutation({
		mutationFn: (rating: number | null) =>
			setTargetRating({
				data: { ...settingEntry(window.localStorage), timeClass, rating },
			}),
		onSuccess: saved,
	});
	const label = timeClass === "blitz" ? "Blitz" : "Rapid";
	const value = Number(draft);
	const valid = /^\d{3,4}$/.test(draft) && value >= 100 && value <= 3500;

	function submit(event: FormEvent) {
		event.preventDefault();
		if (valid) save.mutate(value);
	}

	return (
		<form
			className="flex flex-wrap items-end gap-2"
			onSubmit={submit}
			data-testid={`target-form-${timeClass}`}
		>
			<label className="flex flex-col gap-1">
				<span className="text-sm font-medium">{label} target</span>
				<input
					inputMode="numeric"
					aria-label={`${label} target rating`}
					value={draft}
					onChange={(e) => setDraft(e.target.value.replace(/\D/g, ""))}
					placeholder="2000"
					className="num h-11 w-28 rounded-md border border-rule bg-paper px-3 text-base"
				/>
			</label>
			<button
				type="submit"
				disabled={!valid || save.isPending}
				className="h-11 rounded-md bg-ink px-4 font-medium text-paper disabled:opacity-50"
			>
				Set {label.toLowerCase()} target
			</button>
			{current !== null ? (
				<button
					type="button"
					disabled={save.isPending}
					onClick={() => {
						setDraft("");
						save.mutate(null);
					}}
					className="h-11 rounded-md border border-ink px-4 font-medium disabled:opacity-50"
				>
					Clear {label.toLowerCase()} target
				</button>
			) : null}
			{current !== null ? (
				<p
					className="num w-full text-sm text-ink-soft"
					data-testid={`target-current-${timeClass}`}
				>
					Current target: {current}
				</p>
			) : null}
			{save.isError ? (
				<p role="alert" className="w-full text-sm text-loss">
					Could not save the target.
				</p>
			) : null}
		</form>
	);
}

function DeleteAccount() {
	const [confirming, setConfirming] = useState(false);
	const remove = useMutation({
		mutationFn: () => deleteAccount(),
		onSuccess: ({ signOutUrl }) => window.location.assign(signOutUrl ?? "/"),
	});
	return (
		<section className="mt-6 flex flex-col gap-3 border-t border-rule pt-6">
			<h2 className="text-lg">Delete account</h2>
			<p className="text-sm text-ink-soft">
				Deletes your Linked Accounts, Answers, Drills, Repertoire, settings and
				Progress within 24 hours, and the Games nobody else links. This cannot
				be undone.
			</p>
			{confirming ? (
				<div
					className="flex flex-col gap-3 rounded-md border border-loss p-4"
					role="alertdialog"
					aria-label="Confirm account deletion"
				>
					<p className="font-medium">
						Delete everything {app.displayName} holds about you?
					</p>
					<div className="flex flex-wrap gap-2">
						<button
							type="button"
							disabled={remove.isPending}
							onClick={() => remove.mutate()}
							className="h-11 rounded-md bg-loss px-4 font-medium text-white disabled:opacity-50"
						>
							{remove.isPending ? "Deleting..." : "Delete my account"}
						</button>
						<button
							type="button"
							onClick={() => setConfirming(false)}
							className="h-11 rounded-md border border-ink px-4 font-medium"
						>
							Keep my account
						</button>
					</div>
					{remove.isError ? (
						<p role="alert" className="text-sm text-loss">
							Could not delete the account. Try again.
						</p>
					) : null}
				</div>
			) : (
				<button
					type="button"
					onClick={() => setConfirming(true)}
					className="h-11 self-start rounded-md border border-loss px-4 font-medium text-loss"
				>
					Delete account
				</button>
			)}
		</section>
	);
}
