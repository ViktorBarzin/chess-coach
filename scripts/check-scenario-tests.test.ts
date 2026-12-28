/**
 * The scenario check: IDs from a spec, titles from Bun, Playwright and
 * pytest sources, and which IDs no title covers. The fixture IDs are US9x,
 * so the scan of this file covers no real scenario.
 */
import { describe, expect, test } from "bun:test";

import {
	missingScenarios,
	pytestTitles,
	scenarioIds,
	testTitles,
} from "./check-scenario-tests";

const T = "test";

describe("check-scenario-tests", () => {
	test("collects bold scenario IDs once each, in order", () => {
		const spec = [
			"1. **US91.1** **Given** a, **When** b, **Then** c.",
			"2. **US91.2** **Given** d.",
			"See US91.3 without bold, and **US91.1** again.",
		].join("\n");
		expect(scenarioIds(spec)).toEqual(["US91.1", "US91.2"]);
	});

	test("reads test and it titles with modifiers, quotes and line breaks, not describe", () => {
		const source = [
			`${T}("US92.1 a.b: one", () => {});`,
			`it('US92.2 two', () => {});`,
			`${T}.skipIf(!ready)(\n\t"US92.3 three",\n\tasync () => {},\n);`,
			`${T}.each([1, 2])(\`US92.4 four %d\`, () => {});`,
			`${T}.describe("US92.5 a block", () => {});`,
			`describe("US92.6 a block", () => {});`,
			`expect(x).toBeDefined(); latest("US92.7 not a test");`,
		].join("\n");
		expect(testTitles(source)).toEqual([
			"US92.1 a.b: one",
			"US92.2 two",
			"US92.3 three",
			"US92.4 four %d",
		]);
	});

	test("maps pytest functions named test_usN_M to USN.M, any case", () => {
		const source = [
			"def test_us93_1_claims_newest():",
			"    pass",
			"async def TEST_US93_12_restart():",
			"def test_queue_order():",
			"def test_us93_x():",
		].join("\n");
		expect(pytestTitles(source)).toEqual(["US93.1", "US93.12"]);
	});

	test("an ID is covered only by a title that starts with it", () => {
		const ids = ["US94.1", "US94.2", "US94.3"];
		const titles = [
			"US94.10 another scenario",
			"a test about US94.2",
			"US94.3 x: y",
		];
		expect(missingScenarios(ids, titles)).toEqual(["US94.1", "US94.2"]);
	});
});
