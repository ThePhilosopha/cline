import { describe, expect, it } from "vitest";
import { parseXml, writeXml } from "./xml";

describe("xml", () => {
	it("xml round trip is exact", () => {
		for (const xml of [
			'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:a xmlns:w="u:w" x=\'1 > 0\'><!-- a <b> --><w:t xml:space="preserve"> A &amp; B &#163; </w:t><![CDATA[<raw>]]><w:br/><w:c  y="2" /><w:d></w:d></w:a>\n',
			"<a>é 👍🏽</a>",
		]) {
			expect(writeXml(parseXml(xml))).toBe(xml);
		}
	});

	it("refuses what a Word file never holds", () => {
		for (const xml of [
			'<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>',
			"<a><b></a>",
			"<a>",
			"<a></a></b>",
			"<a".repeat(3),
			"<a>".repeat(5_000) + "</a>".repeat(5_000),
		]) {
			expect(() => parseXml(xml)).toThrow(
				"This document could not be opened. It may be damaged or password protected.",
			);
		}
	});
});
