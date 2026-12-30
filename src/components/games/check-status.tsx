/**
 * "Check for new Games" and the status line under it (005 US1). The button
 * needs the server and is disabled offline (`check.offline`) and for a
 * minute after a tap (`check.cooldown`); the line shows the latest Import
 * Check, whoever started it (`status.line`).
 */
import { NeedsConnection, useOnline } from "../connection";
import { Button } from "../ui/button";
import { checkButton, statusLine } from "./status";
import { useCheckNow, useCheckStatus, useNow } from "./use-games";

export function CheckStatus() {
	const browserOnline = useOnline();
	const status = useCheckStatus(true);
	const tap = useCheckNow();
	// The server out of reach counts as no connection until it answers again.
	const online = browserOnline && !(status.error instanceof NeedsConnection);
	const view = status.data;
	const cooling =
		view?.cooldownUntil != null && Date.parse(view.cooldownUntil) > Date.now();
	const now = useNow(true, cooling ? 1000 : 15_000);
	const button = checkButton(view, now, online);
	const line = view
		? statusLine(view, now)
		: { state: "none" as const, text: "" };
	const checking = tap.isPending || line.state === "checking";
	return (
		<section
			className="flex shrink-0 flex-col gap-1.5"
			aria-label="New Games"
			data-testid="check"
		>
			<Button
				variant="outline"
				className="h-11 w-full border-ink text-base"
				data-testid="check-button"
				disabled={button.disabled || tap.isPending}
				onClick={() => tap.mutate()}
			>
				{button.label}
			</Button>
			<p
				className="h-10 text-sm leading-5 text-ink-soft"
				data-testid="check-status"
				data-state={checking ? "checking" : line.state}
				aria-live="polite"
			>
				{!online
					? "Checking for new Games needs a connection."
					: checking
						? "Checking chess.com for new Games..."
						: tap.error instanceof NeedsConnection
							? "Checking for new Games needs a connection."
							: tap.isError || status.isError
								? "Could not reach the app's server. Try again."
								: line.text}
			</p>
		</section>
	);
}
