import { expect, test } from "@playwright/test";

import { app } from "../src/app.config";
import {
	addUser,
	call,
	chesscomPlayer,
	collectErrors,
	freshEmail,
	linkFromHome,
	newPlayer,
} from "./fixtures";

test.use({ viewport: { width: 390, height: 844 } });

test("001 US1.1 signup.landing: a visitor sees what chess-coach does and a sign-up and sign-in choice", async ({
	page,
}) => {
	const errors = collectErrors(page);
	const home = await page.goto("/");
	expect(home?.status()).toBe(200);
	await expect(
		page.getByRole("heading", {
			name: /mistakes from your own chess\.com Games/,
		}),
	).toBeVisible();
	await expect(
		page.getByText("analyses your last 300 blitz and rapid Games"),
	).toBeVisible();
	await expect(page.getByRole("link", { name: "Sign up" })).toBeVisible();
	await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
	await expect(
		page.getByText("With Google, GitHub or an email and passkey."),
	).toBeVisible();

	// Sign-in runs in a popup that closes itself; the page picks up the session.
	const email = freshEmail("landing");
	await addUser(email, [app.usersGroup]);
	await call("/login-as", { username: email });
	const popup = page.waitForEvent("popup");
	await page.getByRole("link", { name: "Sign in" }).click();
	await (await popup).waitForEvent("close");
	await expect(page.getByTestId("ask-username")).toBeVisible();
	await expect(page).toHaveURL(/\/$/);
	expect(errors).toEqual([]);
});

test("001 US1.2 signup.open: a new account is a Player at once and is asked for a chess.com username", async ({
	browser,
}) => {
	const { page } = await newPlayer(browser, "newcomer", app.usersGroup);
	const errors = collectErrors(page);
	await expect(page).not.toHaveURL(/pending/);
	await expect(page.getByTestId("ask-username")).toBeVisible();
	await expect(page.getByLabel("chess.com username")).toBeVisible();
	expect(errors).toEqual([]);
});

test("001 US1.3 link.checks-username, outcome.signup-to-backfill-2min: a username that exists becomes the Linked Account and the Backfill starts", async ({
	browser,
}) => {
	const username = await chesscomPlayer(12);
	const started = Date.now();
	const { page } = await newPlayer(browser, "linker", app.usersGroup);
	const errors = collectErrors(page);
	await linkFromHome(page, username);
	await expect(page.getByTestId("linked-username")).toHaveText(username);
	await expect(page.getByTestId("backfill")).toBeVisible();
	await expect(page.getByTestId("backfill-total")).toHaveText("12", {
		timeout: 20_000,
	});
	expect(Date.now() - started).toBeLessThan(120_000);
	await page.reload();
	await expect(page.getByTestId("linked-username")).toHaveText(username);
	expect(errors).toEqual([]);
});

test("001 US1.4 link.checks-username: a username chess.com does not know is refused and nothing is linked", async ({
	browser,
}) => {
	const { page } = await newPlayer(browser, "typo", app.usersGroup);
	await linkFromHome(page, "nosuchplayer-zz9");
	await expect(page.getByTestId("link-error")).toContainText(
		'chess.com has no player named "nosuchplayer-zz9"',
	);
	await expect(page.getByTestId("ask-username")).toBeVisible();
	await page.reload();
	await expect(page.getByTestId("ask-username")).toBeVisible();
	await expect(page.getByTestId("linked-username")).toHaveCount(0);
});

test("001 US1.5 link.shared-username: two Players link the same username and keep their own data", async ({
	browser,
}) => {
	const username = await chesscomPlayer(6);
	const first = await newPlayer(browser, "first", app.usersGroup);
	const second = await newPlayer(browser, "second", app.usersGroup);
	await linkFromHome(first.page, username);
	await expect(first.page.getByTestId("linked-username")).toHaveText(username);
	await linkFromHome(second.page, username);
	await expect(second.page.getByTestId("linked-username")).toHaveText(username);

	// The first Player's target rating is theirs alone.
	await first.page.goto("/settings");
	await first.page.getByLabel("Blitz target rating").fill("1900");
	await first.page.getByRole("button", { name: "Set blitz target" }).click();
	await expect(first.page.getByTestId("target-current-blitz")).toHaveText(
		"Current target: 1900",
	);
	await second.page.goto("/settings");
	await expect(second.page.getByLabel("Blitz target rating")).toHaveValue("");
	await expect(second.page.getByTestId("target-current-blitz")).toHaveCount(0);
});
