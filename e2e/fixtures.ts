import type { Browser, Page } from "@playwright/test";

const control = `http://127.0.0.1:${process.env.E2E_CONTROL_PORT}`;

export async function call(
	path: string,
	body: Record<string, unknown> = {},
): Promise<unknown> {
	const res = await fetch(`${control}${path}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
	if (!res.ok)
		throw new Error(`${path} answered ${res.status}: ${await res.text()}`);
	return res.json();
}

export async function addUser(
	username: string,
	groups: string[],
): Promise<void> {
	await call("/user", { username, groups });
}

/** Errors a page logs; a server-only module in the client bundle shows up here. */
export function collectErrors(page: Page): string[] {
	const errors: string[] = [];
	page.on("pageerror", (err) => errors.push(err.message));
	page.on("console", (msg) => {
		if (msg.type() === "error") errors.push(msg.text());
	});
	return errors;
}

/** A fresh browser context signed in as `username` through the mock provider. */
export async function signedInPage(
	browser: Browser,
	username: string,
	path = "/",
): Promise<Page> {
	const context = await browser.newContext();
	const page = await context.newPage();
	await call("/login-as", { username });
	await page.goto(`/api/auth/start?return=${encodeURIComponent(path)}`);
	return page;
}

const chesscomControl = `http://127.0.0.1:${process.env.E2E_CHESSCOM_PORT}/_control`;

/** Drive the fake chess.com (scripts/fake-chesscom.ts): add-game, fail, reset. */
export async function chesscom(
	path: "add-game" | "fail" | "reset",
	body: Record<string, unknown> = {},
): Promise<void> {
	const res = await fetch(`${chesscomControl}/${path}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
	if (!res.ok) throw new Error(`fake chess.com ${path} answered ${res.status}`);
}

/** The requests the fake chess.com has answered, oldest first. */
export async function chesscomRequests(): Promise<
	{ path: string; status: number; startedAt: number; endedAt: number }[]
> {
	return (await fetch(`${chesscomControl}/requests`)).json() as Promise<
		{ path: string; status: number; startedAt: number; endedAt: number }[]
	>;
}

/** A username's Games in the order their Analysis finished. */
export async function analysedOrder(
	username: string,
): Promise<{ id: string; endTime: string; finishedAt: string }[]> {
	return (await call("/analysed-order", { username })) as {
		id: string;
		endTime: string;
		finishedAt: string;
	}[];
}

/** A username's rating after each imported Game, oldest first. */
export async function ratings(
	username: string,
): Promise<{ timeClass: "blitz" | "rapid"; rating: number }[]> {
	return (await call("/ratings", { username })) as {
		timeClass: "blitz" | "rapid";
		rating: number;
	}[];
}

/** An email no other test uses, so each test gets a fresh Player. */
export function freshEmail(name: string): string {
	return `${name}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@example.com`;
}

/**
 * A new Player, signed in. With open sign-up Authentik's enrollment puts
 * every new account in the users group at once (signup.open), so the mock
 * user starts in it.
 */
export async function newPlayer(
	browser: Browser,
	name: string,
	usersGroup: string,
): Promise<{ page: Page; email: string }> {
	const email = freshEmail(name);
	await addUser(email, [usersGroup]);
	const page = await signedInPage(browser, email);
	await page.setViewportSize({ width: 390, height: 844 });
	return { page, email };
}

/** Link a chess.com username from the home page's form. */
export async function linkFromHome(
	page: Page,
	username: string,
): Promise<void> {
	await page.getByLabel("chess.com username").fill(username);
	await page.getByRole("button", { name: "Link account" }).click();
}

/** A chess.com player only this test uses, with `count` Games on the fake. */
export async function chesscomPlayer(count: number): Promise<string> {
	const username = `e2e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
	await call("/chesscom-player", { username, count });
	return username;
}
