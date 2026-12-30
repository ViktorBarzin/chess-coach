import { describe, expect, test } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";

import { Tabs } from "./tabs";

function Draft() {
	const [text, setText] = useState("");
	return (
		<input
			aria-label="Draft"
			value={text}
			onChange={(e) => setText(e.target.value)}
		/>
	);
}

describe("Tabs", () => {
	test("layout.no-scroll: one panel shows at a time, and a hidden tab keeps what was typed in it", () => {
		render(
			<Tabs
				label="Sections"
				items={[
					{ key: "a", label: "First", content: <Draft /> },
					{ key: "b", label: "Second", content: <p>Second panel</p> },
					{ key: "c", label: "Third", content: <p>Never</p>, disabled: true },
				]}
			/>,
		);
		const [first, second, third] = screen.getAllByRole("tab");
		expect(first).toHaveAttribute("aria-selected", "true");
		expect(third).toBeDisabled();
		expect(
			screen.getByText("Second panel").closest("[role=tabpanel]"),
		).toHaveAttribute("hidden");

		fireEvent.change(screen.getByLabelText("Draft"), {
			target: { value: "1900" },
		});
		fireEvent.click(second as HTMLElement);
		expect(second).toHaveAttribute("aria-selected", "true");
		expect(
			screen.getByText("Second panel").closest("[role=tabpanel]"),
		).not.toHaveAttribute("hidden");

		fireEvent.click(first as HTMLElement);
		expect(screen.getByLabelText("Draft")).toHaveValue("1900");
	});

	test("layout.no-scroll: the arrow keys move between the enabled tabs, and a kept value reports the pick", () => {
		const picked: string[] = [];
		render(
			<Tabs
				label="Sections"
				value="a"
				onChange={(k) => picked.push(k)}
				items={[
					{ key: "a", label: "First", content: null },
					{ key: "b", label: "Second", content: null, disabled: true },
					{ key: "c", label: "Third", content: null },
				]}
			/>,
		);
		fireEvent.keyDown(screen.getByRole("tablist"), { key: "ArrowRight" });
		expect(picked).toEqual(["c"]);
	});
});
