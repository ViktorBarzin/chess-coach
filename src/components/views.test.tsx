import { describe, expect, test } from "bun:test";
import { render, screen, within } from "@testing-library/react";

import type { BackfillView, ProgressView } from "#/lib/views";
import { BackfillPanel } from "./backfill-panel";
import { RatingChart } from "./charts/rating-chart";
import { CostBars } from "./cost-bars";

const running: BackfillView = {
	state: "running",
	total: 300,
	imported: 120,
	analysed: 45,
	failed: 0,
	etaSeconds: 5400,
	delayedUntil: null,
	noGames: false,
};

describe("BackfillPanel", () => {
	test("backfill.progress-visible: imported and Analysed out of the total, and the time left", () => {
		render(<BackfillPanel view={running} />);
		expect(screen.getByTestId("backfill-imported")).toHaveTextContent("120");
		expect(screen.getByTestId("backfill-analysed")).toHaveTextContent("45");
		expect(screen.getByTestId("backfill-total")).toHaveTextContent("300");
		expect(screen.getByTestId("backfill-eta")).toHaveTextContent(
			"about 1 h 30 min",
		);
		const bar = screen.getByRole("progressbar");
		expect(bar).toHaveAttribute("aria-valuenow", "45");
		expect(bar).toHaveAttribute("aria-valuemax", "300");
	});

	test("import.backs-off: a delayed import says chess.com is not answering", () => {
		render(
			<BackfillPanel
				view={{ ...running, delayedUntil: "2026-12-28T10:05:00.000Z" }}
			/>,
		);
		expect(screen.getByRole("status")).toHaveTextContent(
			"chess.com is not answering, retrying",
		);
	});

	test("001 US2.5 backfill.scope: no blitz or rapid Games tells the Player when Mistake Drills appear", () => {
		render(
			<BackfillPanel
				view={{
					...running,
					state: "done",
					total: 0,
					imported: 0,
					analysed: 0,
					etaSeconds: null,
					noGames: true,
				}}
			/>,
		);
		expect(screen.getByTestId("backfill-no-games")).toHaveTextContent(
			"Mistake Drills will appear after your first blitz or rapid Game",
		);
	});
});

describe("CostBars", () => {
	const costs = [
		{ candidate: "opening" as const, cost: 3.2 },
		{ candidate: "time_trouble" as const, cost: 7.9 },
		{ candidate: "endgame" as const, cost: 1.1 },
	];

	test("focus.explains: every candidate's cost side by side, the highest marked", () => {
		render(<CostBars costs={costs} highlight="time_trouble" />);
		const rows = screen.getAllByTestId("cost-row");
		expect(rows).toHaveLength(3);
		expect(rows[0]).toHaveAttribute("data-candidate", "time_trouble");
		expect(within(rows[0] as HTMLElement).getByText("7.9")).toBeTruthy();
		expect(rows[0]).toHaveAttribute("data-highlight", "true");
		expect(rows[1]).toHaveAttribute("data-highlight", "false");
	});
});

describe("RatingChart", () => {
	const points: ProgressView["ratings"][number]["points"] = [
		{ at: "2026-11-01T10:00:00.000Z", rating: 1480, gameId: "a" },
		{ at: "2026-11-08T10:00:00.000Z", rating: 1510, gameId: "b" },
		{ at: "2026-11-15T10:00:00.000Z", rating: 1544, gameId: "c" },
	];

	test("progress.rating-history: one point per Game, the latest rating named", () => {
		render(<RatingChart timeClass="blitz" points={points} target={null} />);
		const chart = screen.getByRole("img", { name: /blitz rating/i });
		expect(chart.querySelectorAll("[data-point]")).toHaveLength(3);
		expect(screen.getByTestId("rating-blitz-latest")).toHaveTextContent("1544");
		expect(screen.queryByTestId("target-blitz")).toBeNull();
	});

	test("progress.target-rating: the target shows as a line with the distance to it", () => {
		render(<RatingChart timeClass="blitz" points={points} target={2000} />);
		expect(screen.getByTestId("target-blitz-line")).toBeTruthy();
		expect(screen.getByTestId("target-blitz")).toHaveTextContent(
			"456 to go to 2000",
		);
	});
});
