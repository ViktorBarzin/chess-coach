/**
 * UUIDv7 (RFC 9562 section 5.7) for log entry ids made on the device
 * (`log.device-ids`). 48 bits of Unix milliseconds, then a 12-bit counter in
 * rand_a (RFC 9562 section 6.2, method 1), then 62 random bits. The counter
 * starts at a random value below 2048 each millisecond and counts up within
 * it, so ids made in one millisecond on one device still sort in the order
 * they were made, which is the tie-break after `madeAt`.
 */

const MAX_COUNTER = 0xfff;

let lastMs = -1;
let counter = 0;

function randomBytes(n: number): Uint8Array {
	return crypto.getRandomValues(new Uint8Array(n));
}

export function uuidv7(nowMs: number = Date.now()): string {
	let ms = Math.max(nowMs, lastMs);
	if (ms === lastMs) {
		counter += 1;
		if (counter > MAX_COUNTER) {
			// The counter ran out within one millisecond: borrow the next one.
			ms += 1;
			counter = 0;
		}
	} else {
		counter = ((randomBytes(2)[0] ?? 0) << 3) & 0x7ff;
	}
	lastMs = ms;

	const b = randomBytes(16);
	// 48-bit big-endian timestamp. Bit operations would truncate to 32 bits.
	let t = ms;
	for (let i = 5; i >= 0; i--) {
		b[i] = t % 256;
		t = Math.floor(t / 256);
	}
	b[6] = 0x70 | (counter >> 8);
	b[7] = counter & 0xff;
	b[8] = 0x80 | ((b[8] ?? 0) & 0x3f);

	const hex = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
