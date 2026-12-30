import { expect, test } from "bun:test";

import { TABS } from "./tab-bar";

test("005 US3.1 list.opens-report: a Game Report and its training keep Home marked, the tab whose list opened them", () => {
	const owner = (path: string) => TABS.find((t) => t.owns(path))?.to;
	expect(owner("/")).toBe("/");
	expect(owner("/games/g1")).toBe("/");
	expect(owner("/games/g1/train")).toBe("/");
	expect(owner("/gamesx")).toBeUndefined();
	expect(owner("/session")).toBe("/session");
});
