import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";

/** Caps one unpacked part, so a crafted archive cannot exhaust memory. */
export const MAX_PART_BYTES = 100 * 1024 * 1024;
const MAX_TOTAL_BYTES = 500 * 1024 * 1024;

const DAMAGED =
	"This document could not be opened. It may be damaged or password protected.";
const TOO_LARGE = "This document is too large to open.";
const NOT_TEXT =
	"This is an Office or PDF file, so it cannot be written as text. Use create_document or edit_document for Word files.";

/** Files that writing text into would break. */
export const OFFICE_FILE =
	/\.(docx|docm|dotx|xlsx|xlsm|xltx|pptx|pptm|doc|xls|ppt|odt|rtf|pdf|pages|numbers|key)$/i;

export function refuseOfficeFile(path: string): void {
	if (OFFICE_FILE.test(path)) throw new Error(NOT_TEXT);
}

export type OfficeZip = {
	names: string[];
	read(name: string): string;
	bytes(name: string): Buffer | undefined;
};

type Entry = {
	flags: number;
	method: number;
	time: number;
	date: number;
	crc: number;
	size: number;
	packed: Buffer;
};

/** Office files are ZIP archives of XML parts. ZIP64 is not supported. */
function readEntries(data: Buffer): Map<string, Entry> {
	const entries = new Map<string, Entry>();
	let total = 0;
	try {
		const end = data.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
		if (end < 0) throw new Error(DAMAGED);
		let offset = data.readUInt32LE(end + 16);
		for (let left = data.readUInt16LE(end + 10); left > 0; left -= 1) {
			const packedSize = data.readUInt32LE(offset + 20);
			const nameLength = data.readUInt16LE(offset + 28);
			const local = data.readUInt32LE(offset + 42);
			const start =
				local +
				30 +
				data.readUInt16LE(local + 26) +
				data.readUInt16LE(local + 28);
			const flags = data.readUInt16LE(offset + 8);
			// Bit 0 marks an encrypted part.
			if (flags & 1 || start + packedSize > data.length) {
				throw new Error(DAMAGED);
			}
			const size = data.readUInt32LE(offset + 24);
			total += size;
			entries.set(
				data.toString("utf8", offset + 46, offset + 46 + nameLength),
				{
					flags,
					method: data.readUInt16LE(offset + 10),
					time: data.readUInt16LE(offset + 12),
					date: data.readUInt16LE(offset + 14),
					crc: data.readUInt32LE(offset + 16),
					size,
					packed: data.subarray(start, start + packedSize),
				},
			);
			offset +=
				46 +
				nameLength +
				data.readUInt16LE(offset + 30) +
				data.readUInt16LE(offset + 32);
		}
	} catch {
		throw new Error(DAMAGED);
	}
	if (total > MAX_TOTAL_BYTES) throw new Error(TOO_LARGE);
	return entries;
}

export function openOfficeZip(data: Buffer): OfficeZip {
	const entries = readEntries(data);
	// Declared sizes can lie, so what is really unpacked is counted too.
	const unpacked = new Map<string, number>();
	const bytes = (name: string): Buffer | undefined => {
		const entry = entries.get(name);
		if (!entry) return undefined;
		if (entry.method === 0) return entry.packed;
		unpacked.delete(name);
		const used = [...unpacked.values()].reduce((sum, size) => sum + size, 0);
		try {
			const content = inflateRawSync(entry.packed, {
				maxOutputLength: Math.max(
					1,
					Math.min(MAX_PART_BYTES, MAX_TOTAL_BYTES - used),
				),
			});
			unpacked.set(name, content.length);
			return content;
		} catch (error) {
			const tooLarge =
				(error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE";
			throw new Error(tooLarge ? TOO_LARGE : DAMAGED);
		}
	};
	return {
		names: [...entries.keys()],
		read: (name) => bytes(name)?.toString("utf8") ?? "",
		bytes,
	};
}

/** Entries not in `changes` keep their original compressed bytes and order. */
export function rewriteOfficeZip(
	data: Buffer,
	changes: Record<string, string | Buffer>,
): Buffer {
	const entries = readEntries(data);
	for (const [name, content] of Object.entries(changes)) {
		const raw = Buffer.from(content);
		entries.set(name, {
			flags: 0x0800, // the name is UTF-8
			method: 8,
			time: 0,
			date: 0x21, // 1 January 1980, the earliest a ZIP can say
			crc: crc32(raw),
			size: raw.length,
			packed: deflateRawSync(raw),
		});
	}

	const files: Buffer[] = [];
	const directory: Buffer[] = [];
	let offset = 0;
	for (const [name, entry] of entries) {
		const nameBytes = Buffer.from(name);
		// The fields both headers share, from "version needed" to "extra length".
		const shared = Buffer.alloc(26);
		shared.writeUInt16LE(20, 0);
		shared.writeUInt16LE(entry.flags & ~0x0008, 2); // no data descriptor
		shared.writeUInt16LE(entry.method, 4);
		shared.writeUInt16LE(entry.time, 6);
		shared.writeUInt16LE(entry.date, 8);
		shared.writeUInt32LE(entry.crc, 10);
		shared.writeUInt32LE(entry.packed.length, 14);
		shared.writeUInt32LE(entry.size, 18);
		shared.writeUInt16LE(nameBytes.length, 22);

		const tail = Buffer.alloc(14);
		tail.writeUInt32LE(offset, 10);
		files.push(Buffer.from("PK\x03\x04"), shared, nameBytes, entry.packed);
		directory.push(Buffer.from("PK\x01\x02\x14\x00"), shared, tail, nameBytes);
		offset += 30 + nameBytes.length + entry.packed.length;
	}
	const listing = Buffer.concat(directory);
	const end = Buffer.alloc(22);
	end.write("PK\x05\x06", 0, "latin1");
	end.writeUInt16LE(entries.size, 8);
	end.writeUInt16LE(entries.size, 10);
	end.writeUInt32LE(listing.length, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...files, listing, end]);
}
