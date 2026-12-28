import { describe, expect, test } from "bun:test";

import { deviceId, settingEntry } from "./device";

function memoryStorage(): Storage {
	const data = new Map<string, string>();
	return {
		get length() {
			return data.size;
		},
		clear: () => data.clear(),
		getItem: (k) => data.get(k) ?? null,
		key: (i) => [...data.keys()][i] ?? null,
		removeItem: (k) => void data.delete(k),
		setItem: (k, v) => void data.set(k, v),
	};
}

describe("device id and log entries", () => {
	test("the device id is made once and kept", () => {
		const storage = memoryStorage();
		const first = deviceId(storage);
		expect(first).toMatch(/^[0-9a-f-]{36}$/);
		expect(deviceId(storage)).toBe(first);
	});

	test("each setting entry gets a fresh id, this device and the time", () => {
		const storage = memoryStorage();
		const now = new Date("2026-12-28T10:00:00Z");
		const a = settingEntry(storage, now);
		const b = settingEntry(storage, now);
		expect(a.id).not.toBe(b.id);
		expect(a.deviceId).toBe(deviceId(storage));
		expect(a.madeAt).toBe("2026-12-28T10:00:00.000Z");
	});
});
