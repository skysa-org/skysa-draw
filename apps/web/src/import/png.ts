import { concatBytes } from '@skysa/storage';
import { constants, Deflate } from 'pako';

import { CRC_START, crcDone, crcOver } from '../files/crc32.js';

/** Row `y`'s pixels, 8-bit RGBA, `width * 4` bytes: made a row at a time, so no copy of the whole is held. */
export type RowOf = (y: number) => Uint8Array | Uint8ClampedArray;

// https://www.w3.org/TR/png-3/
const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const FILTER_NONE = new Uint8Array([0]);

const FAST_DEFLATE_LEVEL = 3;

const [EIGHT_BITS, RGBA, DEFLATE_METHOD, ADAPTIVE_FILTERING, NO_INTERLACE] = [8, 6, 0, 0, 0];

const ascii = (text: string): Uint8Array => new TextEncoder().encode(text);

const uint32 = (value: number): readonly number[] => [
	(value >>> 24) & 0xff,
	(value >>> 16) & 0xff,
	(value >>> 8) & 0xff,
	value & 0xff,
];

const chunk = (type: string, data: Uint8Array): readonly Uint8Array[] => {
	const name = ascii(type);
	const crc = crcDone(crcOver(crcOver(CRC_START, name), data));
	return [new Uint8Array(uint32(data.length)), name, data, new Uint8Array(uint32(crc))];
};

const compressed = (height: number, rowOf: RowOf): Uint8Array => {
	const deflate = new Deflate({ level: FAST_DEFLATE_LEVEL });
	Array.from({ length: height }).forEach((_, y) => {
		deflate.push(FILTER_NONE, false);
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
	const header = new Uint8Array([
		...uint32(width),
		...uint32(height),
		EIGHT_BITS,
		RGBA,
		DEFLATE_METHOD,
		ADAPTIVE_FILTERING,
		NO_INTERLACE,
	]);
	return concatBytes([
		new Uint8Array(SIGNATURE),
		...chunk('IHDR', header),
		...chunk('IDAT', compressed(height, rowOf)),
		...chunk('IEND', new Uint8Array(0)),
	]);
};
