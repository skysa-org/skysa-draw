import { constants, Deflate } from 'pako';

/**
 * Pixels as a PNG, written here rather than by a canvas: a canvas holds its
 * pixels premultiplied, so a colour under little alpha does not come back as
 * it went in, a browser caps a canvas's size below what a layer may be, and
 * there is no canvas in a test. 8-bit RGBA, no interlace, every row filtered
 * with None and the whole compressed by `pako`, which `ag-psd` reads with
 * already (https://www.w3.org/TR/png-3/).
 */

/** Row `y`'s pixels, 8-bit RGBA, `width * 4` bytes: made a row at a time, so no copy of the whole is held. */
export type RowOf = (y: number) => Uint8Array | Uint8ClampedArray;

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The filter byte that starts each row: None. */
const NONE = new Uint8Array([0]);

const CRC_TABLE = Int32Array.from({ length: 256 }, (_, n) =>
	Array.from({ length: 8 }).reduce<number>(
		(crc) => (crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1),
		n
	)
);

/* eslint-disable functional/no-loop-statements, functional/no-let -- CRC-32 over a compressed picture of tens of megabytes: a plain loop over the bytes is four times faster than a closure a byte */
/** CRC-32 of `bytes` after `crc`, as PNG computes it over a chunk's type and data. */
const crcOver = (crc: number, bytes: Uint8Array): number => {
	let sofar = crc;
	for (let index = 0; index < bytes.length; index += 1) {
		sofar = (CRC_TABLE[(sofar ^ (bytes[index] ?? 0)) & 0xff] ?? 0) ^ (sofar >>> 8);
	}
	return sofar;
};
/* eslint-enable functional/no-loop-statements, functional/no-let */

const ascii = (text: string): Uint8Array => new TextEncoder().encode(text);

/** `value` as four bytes, most significant first. */
const uint32 = (value: number): readonly number[] => [
	(value >>> 24) & 0xff,
	(value >>> 16) & 0xff,
	(value >>> 8) & 0xff,
	value & 0xff,
];

/** A chunk's parts: its length, its type, its data and the CRC of type and data. */
const chunk = (type: string, data: Uint8Array): readonly Uint8Array[] => {
	const name = ascii(type);
	const crc = (crcOver(crcOver(0xffffffff, name), data) ^ 0xffffffff) >>> 0;
	return [new Uint8Array(uint32(data.length)), name, data, new Uint8Array(uint32(crc))];
};

/** The parts as one array, each copied once into its place. */
const joined = (parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> => {
	const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	parts.reduce((at, part) => {
		whole.set(part, at);
		return at + part.length;
	}, 0);
	return whole;
};

/** The rows, each after its filter byte, compressed as one zlib stream. */
const compressed = (height: number, rowOf: RowOf): Uint8Array => {
	// Level 3: nearly as small as the default 6 for a picture, and a fifth faster.
	const deflate = new Deflate({ level: 3 });
	Array.from({ length: height }).forEach((_, y) => {
		deflate.push(NONE, false);
		const row = rowOf(y);
		deflate.push(new Uint8Array(row.buffer, row.byteOffset, row.length), false);
	});
	deflate.push(new Uint8Array(0), true);
	if (deflate.err !== constants.Z_OK)
		throw new Error(`the pixels could not be compressed: ${deflate.msg}`);
	return deflate.result;
};

/** A `width` by `height` 8-bit RGBA PNG of the rows `rowOf` gives. */
export const pngOf = (width: number, height: number, rowOf: RowOf): Uint8Array<ArrayBuffer> => {
	// Width, height, 8 bits a sample, colour type 6 (RGBA), deflate, filter
	// method 0, no interlace.
	const header = new Uint8Array([...uint32(width), ...uint32(height), 8, 6, 0, 0, 0]);
	return joined([
		new Uint8Array(SIGNATURE),
		...chunk('IHDR', header),
		...chunk('IDAT', compressed(height, rowOf)),
		...chunk('IEND', new Uint8Array(0)),
	]);
};
