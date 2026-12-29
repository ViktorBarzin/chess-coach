import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { formatUtc } from "#/lib/format-time";
import type { LinkResultView } from "#/lib/views";
import { linkAccount } from "#/server/coach.functions";
import {
	NeedsConnection,
	NeedsConnectionNote,
	needsServer,
} from "./connection";

/** The message for a link that did not happen (`link.checks-username`). */
export function linkFailure(result: LinkResultView): string | null {
	switch (result.kind) {
		case "linked":
			return null;
		case "not_found":
			return `chess.com has no player named "${result.username}". Nothing was linked.`;
		case "chesscom_busy":
			return `chess.com is not answering. Try again after ${formatUtc(result.retryAt)}.`;
		case "invalid":
			return "That is not a chess.com username: use letters, digits, - and _.";
	}
}

/**
 * Link, switch to or switch back to a chess.com username. It needs the
 * server: offline it says so and changes nothing (spec 004
 * `offline.says-needs-connection`). A linked result refreshes every query,
 * since every page reads the Linked Account, and starts a sync.
 */
export function useLinkAccount(onLinked?: (result: LinkResultView) => void) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (username: string) =>
			needsServer(() => linkAccount({ data: { username } })),
		networkMode: "always",
		onSuccess: async (result) => {
			if (result.kind !== "linked") return;
			await queryClient.invalidateQueries();
			onLinked?.(result);
		},
	});
}

export function LinkForm({
	submitLabel = "Link account",
	onLinked,
}: {
	submitLabel?: string;
	onLinked?: (result: LinkResultView) => void;
}) {
	const [username, setUsername] = useState("");
	const link = useLinkAccount(onLinked);
	const failure = link.data ? linkFailure(link.data) : null;

	function submit(event: FormEvent) {
		event.preventDefault();
		const next = username.trim();
		if (next) link.mutate(next);
	}

	return (
		<form className="flex flex-col gap-3" onSubmit={submit}>
			<label className="flex flex-col gap-1">
				<span className="text-sm font-medium">chess.com username</span>
				<input
					name="username"
					autoComplete="off"
					autoCapitalize="none"
					autoCorrect="off"
					spellCheck={false}
					maxLength={64}
					value={username}
					onChange={(e) => setUsername(e.target.value)}
					className="h-11 rounded-md border border-rule bg-paper px-3 text-base"
				/>
			</label>
			<button
				type="submit"
				disabled={link.isPending || username.trim() === ""}
				className="inline-flex h-11 items-center justify-center self-start rounded-md bg-ink px-6 font-medium text-paper disabled:opacity-50"
			>
				{link.isPending ? "Checking chess.com..." : submitLabel}
			</button>
			{failure ? (
				<p role="alert" className="text-sm text-loss" data-testid="link-error">
					{failure}
				</p>
			) : null}
			{link.error instanceof NeedsConnection ? (
				<NeedsConnectionNote what="linking an account" />
			) : link.isError ? (
				<p role="alert" className="text-sm text-loss">
					Could not link the account. Try again.
				</p>
			) : null}
		</form>
	);
}
