/**
 * web-push on Bun (research R4): the request it would send for a locally
 * made P-256 subscription carries a valid VAPID JWT and a body the browser
 * can decrypt (RFC 8291, aes128gcm). No push service is contacted.
 */
import { describe, expect, test } from "bun:test";
import {
	createDecipheriv,
	createECDH,
	createPublicKey,
	hkdfSync,
	randomBytes,
	verify,
} from "node:crypto";
import { generateRequestDetails, generateVAPIDKeys } from "web-push";

import { isGone, REMINDER_TTL_SECONDS } from "./push.server";

const b64url = (b: Buffer) => b.toString("base64url");

function browserSubscription() {
	const ecdh = createECDH("prime256v1");
	const publicKey = ecdh.generateKeys();
	const auth = randomBytes(16);
	return {
		ecdh,
		publicKey,
		auth,
		sub: {
			endpoint: "https://push.example.test/send/abc123",
			keys: { p256dh: b64url(publicKey), auth: b64url(auth) },
		},
	};
}

/** RFC 8291 decryption of a single-record aes128gcm body. */
function decrypt(
	body: Buffer,
	ecdh: ReturnType<typeof createECDH>,
	uaPublic: Buffer,
	auth: Buffer,
): string {
	const salt = body.subarray(0, 16);
	const idLen = body[20] ?? 0;
	const asPublic = body.subarray(21, 21 + idLen);
	const cipher = body.subarray(21 + idLen);
	const shared = ecdh.computeSecret(asPublic);
	const keyInfo = Buffer.concat([
		Buffer.from("WebPush: info\0"),
		uaPublic,
		asPublic,
	]);
	const ikm = Buffer.from(hkdfSync("sha256", shared, auth, keyInfo, 32));
	const cek = Buffer.from(
		hkdfSync("sha256", ikm, salt, "Content-Encoding: aes128gcm\0", 16),
	);
	const nonce = Buffer.from(
		hkdfSync("sha256", ikm, salt, "Content-Encoding: nonce\0", 12),
	);
	const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
	decipher.setAuthTag(cipher.subarray(cipher.length - 16));
	const plain = Buffer.concat([
		decipher.update(cipher.subarray(0, cipher.length - 16)),
		decipher.final(),
	]);
	// The record ends with the 0x02 delimiter, then zero padding.
	return plain.subarray(0, plain.lastIndexOf(2)).toString("utf8");
}

describe("web-push on Bun", () => {
	test("encrypts the payload for the subscription and signs a VAPID JWT", () => {
		const vapid = generateVAPIDKeys();
		const { ecdh, publicKey, auth, sub } = browserSubscription();
		const payload = JSON.stringify({
			title: "chess-coach",
			body: "3 Drills due",
			url: "/session",
		});
		const req = generateRequestDetails(sub, payload, {
			TTL: REMINDER_TTL_SECONDS,
			vapidDetails: {
				subject: "mailto:chess-coach@example.test",
				publicKey: vapid.publicKey,
				privateKey: vapid.privateKey,
			},
		});

		expect(req.method).toBe("POST");
		expect(req.endpoint).toBe(sub.endpoint);
		expect(req.headers["Content-Encoding"]).toBe("aes128gcm");
		expect(String(req.headers.TTL)).toBe(String(REMINDER_TTL_SECONDS));
		expect(decrypt(req.body, ecdh, publicKey, auth)).toBe(payload);

		const header = String(req.headers.Authorization);
		const match = /^vapid t=([^,]+), k=(.+)$/.exec(header);
		expect(match).not.toBeNull();
		const [, jwt = "", k] = match ?? [];
		expect(k).toBe(vapid.publicKey);
		const [h = "", c = "", s = ""] = jwt.split(".");
		const claims = JSON.parse(Buffer.from(c, "base64url").toString());
		expect(claims.aud).toBe("https://push.example.test");
		expect(claims.sub).toBe("mailto:chess-coach@example.test");
		const raw = Buffer.from(vapid.publicKey, "base64url");
		const key = createPublicKey({
			key: {
				kty: "EC",
				crv: "P-256",
				x: b64url(raw.subarray(1, 33)),
				y: b64url(raw.subarray(33, 65)),
			},
			format: "jwk",
		});
		const ok = verify(
			"sha256",
			Buffer.from(`${h}.${c}`),
			{ key, dsaEncoding: "ieee-p1363" },
			Buffer.from(s, "base64url"),
		);
		expect(ok).toBe(true);
	});

	test("404 and 410 mean the subscription is gone", () => {
		expect([201, 400, 404, 410, 429, 500].map(isGone)).toEqual([
			false,
			false,
			true,
			true,
			false,
			false,
		]);
	});
});
