/**
 * CRC-32 (IEEE 802.3): the polynomial 0xEDB88320, reflected, as every ZIP and
 * PNG reader has it. One table for the archive (`store/exportDrawings.ts`) and
 * the PNG writer (`import/png.ts`).
 */

const CRC_TABLE = Int32Array.from({ length: 256 }, (_, n) =>
	Array.from({ length: 8 }).reduce<number>(
		(crc) => (crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1),
		n
	)
);

/** The register before any byte. */
export const CRC_START = 0xffffffff;

/* eslint-disable functional/no-loop-statements, functional/no-let -- CRC-32 over a compressed picture or an archive of tens of megabytes: a plain loop over the bytes is four times faster than a closure a byte */
/** The register after `bytes`, from `crc`: a CRC taken over several arrays, as PNG takes one over a chunk's type and data. */
export const crcOver = (crc: number, bytes: Uint8Array): number => {
	let sofar = crc;
	for (let index = 0; index < bytes.length; index += 1) {
		sofar = (CRC_TABLE[(sofar ^ (bytes[index] ?? 0)) & 0xff] ?? 0) ^ (sofar >>> 8);
	}
	return sofar;
};
/* eslint-enable functional/no-loop-statements, functional/no-let */

/** The CRC, unsigned, from the register after the last byte. */
export const crcDone = (crc: number): number => (crc ^ 0xffffffff) >>> 0;

/** CRC-32 of `bytes`, unsigned. `crc32` of the ASCII for `123456789` is 0xCBF43926. */
export const crc32 = (bytes: Uint8Array): number => crcDone(crcOver(CRC_START, bytes));
