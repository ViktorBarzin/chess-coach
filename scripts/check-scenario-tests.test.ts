/**
 * The scenario check: IDs from a spec, titles from Bun, Playwright and
 * pytest sources, and which IDs of a spec no title covers. The fixture IDs
 * are US9x of spec 009, so the scan of this file covers no real scenario.
 */
import { describe, expect, test } from "bun:test";

import {
	missingScenarios,
	pytestTitles,
	scenarioIds,
	specNumber,
	staleScenarios,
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

	test("maps pytest functions named test_NNN_usN_M to NNN USN.M, any case", () => {
		const source = [
			"def test_009_us93_1_claims_newest():",
			"    pass",
			"async def TEST_009_US93_12_restart():",
			"def test_us93_2_no_spec_number():",
			"def test_queue_order():",
			"def test_009_us93_x():",
		].join("\n");
		expect(pytestTitles(source)).toEqual(["009 US93.1", "009 US93.12"]);
	});

	test("the spec number is the leading digits of the spec dir", () => {
		expect(specNumber("specs/009-fixture")).toBe("009");
		expect(specNumber("specs/009-fixture/spec.md")).toBe("009");
		expect(specNumber("specs/010-other/")).toBe("010");
		expect(() => specNumber("specs/fixture")).toThrow("number");
	});

	test("an ID is covered only by a title that starts with the spec number and it", () => {
		const ids = ["US94.1", "US94.2", "US94.3", "US94.4", "US94.5"];
		const titles = [
			"009 US94.10 another scenario",
			"009 US94.1.2 not a scenario ID",
			"a test about 009 US94.2",
			"008 US94.2 another spec",
			"US94.2 no spec number",
			"009 US94.3 x: y",
			"009 US94.4",
			"009 US94.5: x",
		];
		expect(missingScenarios("009", ids, titles)).toEqual(["US94.1", "US94.2"]);
	});

	test("lists titles naming a scenario ID the spec does not have", () => {
		const ids = ["US95.1", "US95.3"];
		const titles = [
			"009 US95.1 a.b: kept",
			"009 US95.2 a.b: removed scenario",
			"009 US95.3: kept",
			"009 US95.30 a.b: renumbered",
			"009 US95.1.2 not a scenario ID",
			"008 US95.2 another spec",
			"a test about 009 US95.4",
		];
		expect(staleScenarios("009", ids, titles)).toEqual([
			"009 US95.2 a.b: removed scenario",
			"009 US95.30 a.b: renumbered",
		]);
	});
});
