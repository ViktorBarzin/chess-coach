import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";

import { app } from "#/app.config";
import { STORAGE_REFUSED } from "#/client/ready";
import { deleteDeviceStore, forgetPlayer } from "#/client/store";
import { useSync } from "#/client/sync/runtime";
import { Page, useCurrentMe } from "#/components/app-shell";
import {
	NeedsConnection,
	NeedsConnectionNote,
	needsServer,
} from "#/components/connection";
import { RemindersPanel } from "#/components/reminders-panel";
import { closeReplicaStore, entryStamp, useShell } from "#/components/replica";
import { signOut } from "#/components/sign-out";
import { SignOutControl } from "#/components/sign-out-control";
import type { TimeClass } from "#/domain/types";
import { queryKeys } from "#/lib/query-keys";
import type { MeView } from "#/lib/views";
import { getAccessStatus } from "#/server/access.functions";
import { deleteAccount, setTimeZone } from "#/server/coach.functions";

/**
 * The Player's settings: time zone (the Focus week starts on Monday 00:00
 * in it), target ratings (`progress.target-rating`), new Drills per day
 * (`schedule.new-limit`), the daily reminder (`reminder.*`), signing out
 * (`safety.signout-warns`) and account deletion (`access.delete-account`).
 * Target ratings, new Drills per day and the reminder time are setting
 * entries on the device and work offline (`settings.logged`); the time
 * zone, turning reminders on or off and deleting the account need the
 * server (`offline.says-needs-connection`).
 */
export const Route = createFileRoute("/_app/settings")({
	component: SettingsPage,
});

function SettingsPage() {
	const me = useCurrentMe();
	const { playerId } = useShell();
	const { append } = useSync();
	const stamp = () => entryStamp(playerId);
	return (
		<Page title="Settings">
			<TimeZone me={me} />
			<Targets me={me} />
			<NewLimit me={me} />
			<RemindersPanel
				current={me.settings.reminderTime}
				append={append}
				stamp={stamp}
			/>
			<ThisDevice />
			<DeleteAccount />
		</Page>
	);
}

/** Reads the pages a setting shows on again, so the old value never flashes back. */
function useSaved(keys: readonly (readonly unknown[])[]) {
	const queryClient = useQueryClient();
	return () =>
		Promise.all(
			keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
		);
}

function timeZones(current: string): string[] {
	const all = Intl.supportedValuesOf("timeZone");
	return all.includes(current) ? all : [current, ...all];
}

function TimeZone({ me }: { me: MeView }) {
	const { playerId } = useShell();
	const queryClient = useQueryClient();
	const saved = useSaved([queryKeys.me, queryKeys.progress, queryKeys.focus]);
	const save = useMutation({
		mutationFn: async (timeZone: string) => {
			const stamp = await entryStamp(playerId);
			await needsServer(() => setTimeZone({ data: { ...stamp, timeZone } }));
			// The server stored the entry: pull it, so the replica's views use it.
			await queryClient.refetchQueries({ queryKey: queryKeys.sync });
		},
		networkMode: "always",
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
			{save.error instanceof NeedsConnection ? (
				<NeedsConnectionNote what="the time zone" />
			) : save.isError ? (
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
	const { append } = useSync();
	const saved = useSaved([queryKeys.me, queryKeys.progress]);
	const [draft, setDraft] = useState(current === null ? "" : String(current));
	const save = useMutation({
		mutationFn: (rating: number | null) =>
			append("setting", { key: `target_rating.${timeClass}`, value: rating }),
		networkMode: "always",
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

const NEW_LIMIT_MIN = 1;
const NEW_LIMIT_MAX = 50;

/** `schedule.new-limit`: how many new Drills a day's Session may start. */
function NewLimit({ me }: { me: MeView }) {
	const { append } = useSync();
	const saved = useSaved([queryKeys.me, queryKeys.training]);
	const current = me.settings.newLimit;
	const [draft, setDraft] = useState(String(current));
	const save = useMutation({
		mutationFn: (newLimit: number) =>
			append("setting", { key: "new_limit", value: newLimit }),
		networkMode: "always",
		onSuccess: saved,
	});
	const value = Number(draft);
	const valid =
		/^\d{1,2}$/.test(draft) && value >= NEW_LIMIT_MIN && value <= NEW_LIMIT_MAX;

	function submit(event: FormEvent) {
		event.preventDefault();
		if (valid && value !== current) save.mutate(value);
	}

	return (
		<form className="flex flex-col gap-2" onSubmit={submit}>
			<h2 className="text-lg">New Drills per day</h2>
			<div className="flex flex-wrap items-end gap-2">
				<label className="flex flex-col gap-1">
					<span className="text-sm text-ink-soft">
						Drills seen for the first time in one day, {NEW_LIMIT_MIN} to{" "}
						{NEW_LIMIT_MAX}. Drills due again always come.
					</span>
					<input
						type="number"
						inputMode="numeric"
						min={NEW_LIMIT_MIN}
						max={NEW_LIMIT_MAX}
						aria-label="New Drills per day"
						data-testid="new-limit"
						value={draft}
						onChange={(e) => setDraft(e.target.value.replace(/\D/g, ""))}
						className="num h-11 w-24 rounded-md border border-rule bg-paper px-3 text-base"
					/>
				</label>
				<button
					type="submit"
					disabled={!valid || value === current || save.isPending}
					className="h-11 rounded-md bg-ink px-4 font-medium text-paper disabled:opacity-50"
				>
					Save
				</button>
			</div>
			<p className="num text-sm text-ink-soft" data-testid="new-limit-current">
				Now: {current} a day
			</p>
			{save.isError ? (
				<p role="alert" className="text-sm text-loss">
					Could not save the number of new Drills.
				</p>
			) : null}
		</form>
	);
}

/**
 * What this device holds: a warning when the browser refused lasting
 * storage (`mirror.lasting-storage`), and signing out. With entries not yet
 * sent or refused, signing out warns first (`safety.signout-warns`); the
 * device's data stays for the next sign-in (`safety.keep-unsent`).
 */
function ThisDevice() {
	const { status } = useSync();
	const queryClient = useQueryClient();
	const persisted = useQuery({
		queryKey: [...queryKeys.me, "persisted"],
		queryFn: async () => (await navigator.storage?.persisted?.()) ?? null,
		networkMode: "always",
	});
	function leave() {
		return signOut({
			sync: () => queryClient.refetchQueries({ queryKey: queryKeys.sync }),
			signOutUrl: async () =>
				(await getAccessStatus({ data: { returnTo: "/" } })).signOutUrl,
		});
	}

	return (
		<section className="flex flex-col gap-3" data-testid="this-device">
			<h2 className="text-lg">This device</h2>
			{persisted.data === false ? (
				<p className="text-sm" data-testid="storage-refused">
					{STORAGE_REFUSED}
				</p>
			) : null}
			<SignOutControl
				unsent={status.unsent}
				rejected={status.rejected}
				onSignOut={leave}
			/>
		</section>
	);
}

function DeleteAccount() {
	const { playerId } = useShell();
	const [confirming, setConfirming] = useState(false);
	const remove = useMutation({
		mutationFn: () => needsServer(() => deleteAccount()),
		networkMode: "always",
		// The one way log entries leave the device (`log.append-only`): only
		// once the server has deleted the account.
		onSuccess: async ({ signOutUrl }) => {
			forgetPlayer();
			await closeReplicaStore(playerId);
			await deleteDeviceStore(playerId).catch((error: unknown) =>
				console.error("delete account: the device store stayed", error),
			);
			window.location.assign(signOutUrl ?? "/");
		},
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
					{remove.error instanceof NeedsConnection ? (
						<NeedsConnectionNote what="deleting the account" />
					) : remove.isError ? (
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
