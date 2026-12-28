/**
 * Where a Player's setting changes come from. Each change is a log entry
 * (ADR 0002) whose id the device makes, so a retried write never lands
 * twice, and which names the device that made it.
 */
const DEVICE_KEY = "chess-coach.device-id";

export function deviceId(storage: Storage): string {
	const known = storage.getItem(DEVICE_KEY);
	if (known) return known;
	const made = crypto.randomUUID();
	storage.setItem(DEVICE_KEY, made);
	return made;
}

export interface EntryStamp {
	id: string;
	deviceId: string;
	madeAt: string;
}

export function settingEntry(storage: Storage, now = new Date()): EntryStamp {
	return {
		id: crypto.randomUUID(),
		deviceId: deviceId(storage),
		madeAt: now.toISOString(),
	};
}
