/**
 * Renders the app icons in public/ from the SVG sources in assets/icon with
 * headless Chromium, so the PNGs and favicon.ico always match the sources.
 *
 *   bun run make:icons
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";

const asset = (name: string) =>
	readFileSync(resolve(import.meta.dir, "../assets/icon", name), "utf8");
const out = (name: string) => resolve(import.meta.dir, "../public", name);

/** Each output: its file, its SVG source, its size and whether it may be transparent. */
const ICONS = [
	{ file: "icon-192.png", svg: "icon.svg", size: 192, transparent: true },
	{ file: "icon-512.png", svg: "icon.svg", size: 512, transparent: true },
	{ file: "favicon-32.png", svg: "icon.svg", size: 32, transparent: true },
	{
		file: "icon-maskable-512.png",
		svg: "icon-maskable.svg",
		size: 512,
		transparent: false,
	},
	// iOS draws its own rounded corners and fills transparency with black.
	{
		file: "apple-touch-icon.png",
		svg: "icon-maskable.svg",
		size: 180,
		transparent: false,
	},
] as const;

/** A one-image .ico that wraps a PNG, which every current browser reads. */
function ico(png: Buffer, size: number): Buffer {
	const head = Buffer.alloc(22);
	head.writeUInt16LE(0, 0);
	head.writeUInt16LE(1, 2);
	head.writeUInt16LE(1, 4);
	head.writeUInt8(size, 6);
	head.writeUInt8(size, 7);
	head.writeUInt16LE(1, 10);
	head.writeUInt16LE(32, 12);
	head.writeUInt32LE(png.length, 14);
	head.writeUInt32LE(22, 18);
	return Buffer.concat([head, png]);
}

const browser = await chromium.launch();
try {
	for (const icon of ICONS) {
		const page = await browser.newPage({
			viewport: { width: icon.size, height: icon.size },
		});
		const svg = asset(icon.svg).replace(
			"<svg ",
			`<svg width="${icon.size}" height="${icon.size}" `,
		);
		await page.setContent(
			`<html><body style="margin:0;background:transparent">${svg}</body></html>`,
		);
		const png = await page.screenshot({ omitBackground: icon.transparent });
		await page.close();
		if (icon.file === "favicon-32.png") {
			writeFileSync(out("favicon.ico"), ico(png, 32));
		} else {
			writeFileSync(out(icon.file), png);
		}
	}
} finally {
	await browser.close();
}
