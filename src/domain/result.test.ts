import { expect, test } from "bun:test";
import { outcome } from "./result";

test("result.outcome: chess.com result codes as win, draw or loss", () => {
	expect(outcome("win")).toBe("win");
	for (const code of [
		"agreed",
		"repetition",
		"stalemate",
		"insufficient",
		"50move",
		"timevsinsufficient",
	]) {
		expect(outcome(code)).toBe("draw");
	}
	for (const code of [
		"checkmated",
		"resigned",
		"timeout",
		"abandoned",
		"lose",
	]) {
		expect(outcome(code)).toBe("loss");
	}
});
