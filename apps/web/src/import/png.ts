import { concatBytes } from '@skysa/storage';
import { constants, Deflate } from 'pako';

import { CRC_START, crcDone, crcOver } from '../files/crc32.js';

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
	const crc = crcDone(crcOver(crcOver(CRC_START, name), data));
	return [new Uint8Array(uint32(data.length)), name, data, new Uint8Array(uint32(crc))];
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
	return concatBytes([
		new Uint8Array(SIGNATURE),
		...chunk('IHDR', header),
		...chunk('IDAT', compressed(height, rowOf)),
		...chunk('IEND', new Uint8Array(0)),
	]);
};
