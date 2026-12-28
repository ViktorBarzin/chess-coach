import { createFileRoute } from "@tanstack/react-router";

/**
 * Today's Session (plan 002, "Session"). Stub: the session-ui owner fills it.
 */
export const Route = createFileRoute("/_app/session")({
	component: SessionPage,
});

function SessionPage() {
	return <h1 className="text-2xl">Today's Session</h1>;
}
