import { describe, expect, mock, test } from "bun:test";

import { signInWithPopup } from "./sign-in";

function fakePopup() {
	return { closed: false, close: mock(() => {}) };
}

describe("signup.landing sign-in popup", () => {
	test("a refused popup falls back to the full-page sign-in", async () => {
		const navigate = mock(() => {});
		const outcome = await signInWithPopup({
			popupUrl: "/api/auth/start?return=%2Fsigned-in",
			pageUrl: "/api/auth/start?return=%2F",
			open: () => null,
			navigate,
			probe: async () => false,
			wait: async () => {},
		});
		expect(outcome).toBe("navigated");
		expect(navigate).toHaveBeenCalledWith("/api/auth/start?return=%2F");
	});

	test("the opener sees the session once the popup lands, then closes it", async () => {
		const popup = fakePopup();
		let probes = 0;
		const outcome = await signInWithPopup({
			popupUrl: "/p",
			pageUrl: "/f",
			open: () => popup,
			navigate: () => {},
			probe: async () => ++probes >= 3,
			wait: async () => {},
		});
		expect(outcome).toBe("signed-in");
		expect(popup.close).toHaveBeenCalled();
	});

	test("a popup closed with no session is abandoned", async () => {
		const popup = fakePopup();
		popup.closed = true;
		const outcome = await signInWithPopup({
			popupUrl: "/p",
			pageUrl: "/f",
			open: () => popup,
			navigate: () => {},
			probe: async () => false,
			wait: async () => {},
		});
		expect(outcome).toBe("abandoned");
	});
});
