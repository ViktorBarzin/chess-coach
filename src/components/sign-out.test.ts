import { beforeEach, describe, expect, test } from "bun:test";

import {
	finishPendingSignOut,
	SIGN_OUT_PATH,
	signOut,
	signOutPending,
} from "./sign-out";

const steps: string[] = [];
const deps = {
	sync: async () => steps.push("sync"),
	forget: () => steps.push("forget"),
	post: async (path: string) => steps.push(`post ${path}`),
	navigate: (url: string) => steps.push(`go ${url}`),
};

beforeEach(() => {
	steps.length = 0;
	localStorage.clear();
});

describe("004 safety.keep-unsent: a sign-out with no connection", () => {
	test("stays pending, and the next open that reaches the server ends the session", async () => {
		await signOut({
			...deps,
			online: () => false,
			signOutUrl: async () => null,
		});
		expect(signOutPending()).toBe(true);

		const post = async (path: string) => steps.push(`late ${path}`);
		const ended = await finishPendingSignOut(
			{ signedIn: true, signOutUrl: null },
			post,
		);
		expect(ended).toBe("ended");
		expect(steps).toEqual(["forget", "go /", `late ${SIGN_OUT_PATH}`]);
		expect(signOutPending()).toBe(false);
	});

	test("follows the sign-out link when sign-out is a link", async () => {
		await signOut({
			...deps,
			online: () => false,
			signOutUrl: async () => null,
		});
		expect(
			await finishPendingSignOut({ signedIn: true, signOutUrl: "/out" }),
		).toEqual({ follow: "/out" });
		expect(signOutPending()).toBe(false);
	});

	test("a failed late sign-out stays pending", async () => {
		await signOut({
			...deps,
			online: () => false,
			signOutUrl: async () => null,
		});
		const failing = () => Promise.reject(new TypeError("Failed to fetch"));
		await expect(
			finishPendingSignOut({ signedIn: true, signOutUrl: null }, failing),
		).rejects.toThrow();
		expect(signOutPending()).toBe(true);
	});

	test("a late sign-out the server refuses stays pending and says so, so the app shows no data and no error page", async () => {
		await signOut({
			...deps,
			online: () => false,
			signOutUrl: async () => null,
		});
		const refused = () => Promise.reject(new Error("sign-out answered 403"));
		expect(
			await finishPendingSignOut({ signedIn: true, signOutUrl: null }, refused),
		).toBe("failed");
		expect(signOutPending()).toBe(true);
	});

	test("an online sign-out leaves nothing pending", async () => {
		await signOut({
			...deps,
			online: () => true,
			signOutUrl: async () => null,
		});
		expect(signOutPending()).toBe(false);
		expect(
			await finishPendingSignOut({ signedIn: true, signOutUrl: null }),
		).toBe("none");
	});
});
