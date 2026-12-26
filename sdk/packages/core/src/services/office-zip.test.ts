import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OFFICE_FILE, openOfficeZip, rewriteOfficeZip } from "./office-zip";

const EMPTY = Buffer.from(`504b0506${"00".repeat(18)}`, "hex");
const DAMAGED =
	"This document could not be opened. It may be damaged or password protected.";

describe("office-zip", () => {
	const sample = () =>
		rewriteOfficeZip(EMPTY, {
			"[Content_Types].xml": "<Types/>",
			"word/document.xml": "<w:document>Harbour Lane £900</w:document>",
			"word/media/photo.png": Buffer.from([0, 255, 1, 254]),
		});
	let dir = "";
	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "office-zip-"));
	});
	afterAll(() => rmSync(dir, { recursive: true, force: true }));

	it("rewriting nothing keeps every entry identical", () => {
		const data = sample();
		const zip = openOfficeZip(rewriteOfficeZip(data, {}));
		expect(zip.names).toEqual(openOfficeZip(data).names);
		for (const name of zip.names) {
			expect(zip.bytes(name)).toEqual(openOfficeZip(data).bytes(name));
		}
	});

	it("a changed entry reads back and the rest are byte-identical", () => {
		const zip = openOfficeZip(
			rewriteOfficeZip(sample(), { "word/document.xml": "<new>é</new>" }),
		);
		expect(zip.names).toEqual([
			"[Content_Types].xml",
			"word/document.xml",
			"word/media/photo.png",
		]);
		expect(zip.read("word/document.xml")).toBe("<new>é</new>");
		expect(zip.bytes("word/media/photo.png")).toEqual(
			Buffer.from([0, 255, 1, 254]),
		);
	});

	it("a new entry can be added", () => {
		const zip = openOfficeZip(
			rewriteOfficeZip(sample(), { "word/styles.xml": "<s/>" }),
		);
		expect(zip.names.at(-1)).toBe("word/styles.xml");
		expect(zip.read("word/styles.xml")).toBe("<s/>");
		expect(zip.bytes("missing")).toBeUndefined();
	});

	it("refuses more than 500 MB unpacked", () => {
		const data = sample();
		let at = -1;
		for (;;) {
			at = data.indexOf(Buffer.from("504b0102", "hex"), at + 1);
			if (at < 0) break;
			data.writeUInt32LE(200 * 1024 * 1024, at + 24);
		}
		expect(() => openOfficeZip(data)).toThrow(
			"This document is too large to open.",
		);
	});

	it("a damaged file gives the plain message", () => {
		const cutOff = sample();
		cutOff.writeUInt32LE(cutOff.length + 50, cutOff.length - 6);
		const scrambled = sample();
		scrambled.fill(0xff, 49, 57);
		expect(() => openOfficeZip(Buffer.from("nope"))).toThrow(DAMAGED);
		expect(() => openOfficeZip(cutOff)).toThrow(DAMAGED);
		expect(() => openOfficeZip(scrambled).read("[Content_Types].xml")).toThrow(
			DAMAGED,
		);
	});

	it("knows which files are not text", () => {
		expect(OFFICE_FILE.test("a/Report.DOCX")).toBe(true);
		expect(OFFICE_FILE.test("Deck.key")).toBe(true);
		expect(OFFICE_FILE.test("notes.md")).toBe(false);
		expect(OFFICE_FILE.test("docx")).toBe(false);
	});

	it.runIf(process.platform === "darwin")(
		"other tools find no errors in a rewritten file",
		() => {
			const path = join(dir, "check.zip");
			writeFileSync(path, rewriteOfficeZip(sample(), { "new.xml": "<a/>" }));
			expect(execFileSync("/usr/bin/unzip", ["-t", path]).toString()).toContain(
				"No errors detected",
			);
		},
	);
});
