import { afterEach, describe, expect, test } from "bun:test";
import { act, fireEvent, render, screen } from "@testing-library/react";

import type { SyncStatus } from "#/lib/sync-types";
import {
	isNetworkFailure,
	NeedsConnection,
	NeedsConnectionNote,
	needsServer,
} from "./connection";
import { formatSyncTime, LastSyncText } from "./replica";
import { SIGN_OUT_PATH, signOut } from "./sign-out";
import { SignOutControl } from "./sign-out-control";
import { SyncStatusText } from "./sync-status";

const idle: SyncStatus = {
	state: "idle",
	unsent: 0,
	rejected: 0,
	lastSyncAt: "2026-12-29T14:02:00.000Z",
	ready: true,
};

const onLine = Object.getOwnPropertyDescriptor(navigator, "onLine");
function setOnline(online: boolean) {
	Object.defineProperty(navigator, "onLine", {
		configurable: true,
		get: () => online,
	});
}
afterEach(() => {
	if (onLine) Object.defineProperty(navigator, "onLine", onLine);
	else delete (navigator as { onLine?: unknown }).onLine;
});

describe("sync status", () => {
	test("004 US2.5 log.pending-count: the sync status shows how many entries wait to be sent", () => {
		render(
			<SyncStatusText status={{ ...idle, state: "offline", unsent: 3 }} />,
		);
		expect(screen.getByTestId("sync-status")).toHaveTextContent(
			"Offline, 3 waiting",
		);
		expect(screen.getByTestId("sync-pending")).toHaveTextContent("3 waiting");
	});

	test("log.pending-count: nothing waiting shows no count", () => {
		render(<SyncStatusText status={idle} />);
		expect(screen.getByTestId("sync-status")).toHaveTextContent("Synced");
		expect(screen.queryByTestId("sync-pending")).toBeNull();
		expect(screen.queryByTestId("sync-rejected")).toBeNull();
	});

	test("entries the server refused are counted apart from the waiting ones", () => {
		render(
			<SyncStatusText
				status={{ ...idle, state: "error", unsent: 1, rejected: 2 }}
			/>,
		);
		expect(screen.getByTestId("sync-pending")).toHaveTextContent("1 waiting");
		expect(screen.getByTestId("sync-rejected")).toHaveTextContent(
			"2 not accepted",
		);
	});
});

describe("004 safety.version-upgrade: a new app version", () => {
	test("is offered while the server asks for an update, and starts only on the Player's tap", async () => {
		let applied = 0;
		const update = {
			waiting: async () => true,
			apply: async () => {
				applied += 1;
			},
		};
		const { rerender } = render(
			<SyncStatusText status={{ ...idle, state: "upgrade" }} update={update} />,
		);
		const button = await screen.findByTestId("sync-update");
		expect(applied).toBe(0);
		fireEvent.click(button);
		expect(applied).toBe(1);
		rerender(<SyncStatusText status={idle} update={update} />);
		expect(screen.queryByTestId("sync-update")).toBeNull();
	});

	test("is not offered while no new version waits", async () => {
		render(
			<SyncStatusText
				status={{ ...idle, state: "upgrade" }}
				update={{ waiting: async () => false, apply: async () => {} }}
			/>,
		);
		await act(async () => {});
		expect(screen.queryByTestId("sync-update")).toBeNull();
	});
});

describe("last sync", () => {
	test("004 US1.4 offline.shows-last-sync: a page shows when the device last received the server's data", () => {
		const at = new Date();
		at.setHours(14, 2, 0, 0);
		render(<LastSyncText at={at.toISOString()} />);
		expect(screen.getByTestId("last-sync")).toHaveTextContent(
			"Last synced 14:02",
		);
	});

	test("offline.shows-last-sync: a sync on another day names the day, and none says so", () => {
		const now = new Date(2026, 11, 29, 9, 0);
		expect(
			formatSyncTime(new Date(2026, 11, 28, 14, 2).toISOString(), now),
		).toBe("28 Dec 14:02");
		render(<LastSyncText at={null} />);
		expect(screen.getByTestId("last-sync")).toHaveTextContent("Not synced yet");
	});
});

describe("needs a connection", () => {
	test("004 US1.5 offline.says-needs-connection: offline, an action that needs the server does not start", async () => {
		setOnline(false);
		let called = false;
		await expect(
			needsServer(async () => {
				called = true;
			}),
		).rejects.toBeInstanceOf(NeedsConnection);
		expect(called).toBe(false);
		render(<NeedsConnectionNote what="linking an account" />);
		expect(screen.getByTestId("needs-connection")).toHaveTextContent(
			"Needs a connection",
		);
	});

	test("offline.says-needs-connection: a request that got no answer needs a connection; a server error stays itself", async () => {
		setOnline(true);
		await expect(
			needsServer(() => Promise.reject(new TypeError("Failed to fetch"))),
		).rejects.toBeInstanceOf(NeedsConnection);
		const refused = new Error("not_found");
		await expect(needsServer(() => Promise.reject(refused))).rejects.toBe(
			refused,
		);
		expect(isNetworkFailure(refused)).toBe(false);
	});
});

describe("sign out", () => {
	test("safety.signout-warns: with unsent entries, Sign out warns first and Cancel keeps the Player signed in", async () => {
		let signedOut = 0;
		render(
			<SignOutControl
				unsent={2}
				rejected={1}
				onSignOut={async () => {
					signedOut += 1;
				}}
			/>,
		);
		fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
		const warning = screen.getByTestId("signout-unsent-warning");
		expect(warning).toHaveTextContent("2 changes have not reached the server");
		expect(warning).toHaveTextContent("1 change was not accepted");
		fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
		expect(screen.queryByTestId("signout-unsent-warning")).toBeNull();
		expect(signedOut).toBe(0);

		fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Sign out anyway" }));
		});
		expect(signedOut).toBe(1);
	});

	test("safety.signout-warns: with nothing unsent, Sign out signs out at once", async () => {
		let signedOut = 0;
		render(
			<SignOutControl
				unsent={0}
				rejected={0}
				onSignOut={async () => {
					signedOut += 1;
				}}
			/>,
		);
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
		});
		expect(screen.queryByTestId("signout-unsent-warning")).toBeNull();
		expect(signedOut).toBe(1);
	});

	test("safety.keep-unsent: online, signing out sends first, then forgets the Player and signs the browser out", async () => {
		const steps: string[] = [];
		await signOut({
			online: () => true,
			sync: async () => steps.push("sync"),
			forget: () => steps.push("forget"),
			signOutUrl: async () => null,
			post: async (path) => steps.push(`post ${path}`),
			navigate: (url) => steps.push(`go ${url}`),
		});
		expect(steps).toEqual(["sync", "forget", `post ${SIGN_OUT_PATH}`, "go /"]);
	});

	test("safety.keep-unsent: offline, signing out sends nothing and only forgets who signed in", async () => {
		const steps: string[] = [];
		await signOut({
			online: () => false,
			sync: async () => steps.push("sync"),
			forget: () => steps.push("forget"),
			signOutUrl: async () => "/oauth2/sign_out",
			post: async (path) => steps.push(`post ${path}`),
			navigate: (url) => steps.push(`go ${url}`),
		});
		expect(steps).toEqual(["forget", "go /"]);
	});

	test("a sign-out link is followed after the sync, and a failed sync still signs out", async () => {
		const steps: string[] = [];
		await signOut({
			online: () => true,
			sync: () => Promise.reject(new Error("offline meanwhile")),
			forget: () => steps.push("forget"),
			signOutUrl: async () => "/oauth2/sign_out?rd=%2F",
			navigate: (url) => steps.push(`go ${url}`),
		});
		expect(steps).toEqual(["forget", "go /oauth2/sign_out?rd=%2F"]);
	});
});
