import {
	DEFAULT_DRAWING_SIZE,
	type DrawingSize,
	imageInfo,
	isDrawingText,
	type PictureInfo,
	readDrawingSize,
} from '@skysa/draw-core';
import { extensionAt, extensionOf, mediaOf } from '@skysa/storage';

const TAKEN: Readonly<Partial<Record<PictureInfo['format'], string>>> = {
	png: 'image/png',
	jpeg: 'image/jpeg',
	gif: 'image/gif',
	webp: 'image/webp',
};

export const SVG_TYPE = 'image/svg+xml';

export type Picture = Readonly<{ type: string; size: DrawingSize }>;

/** What the file says it is: its type, or for a file with none, what its name's extension names. */
export const declaredType = (blob: Blob): string => {
	if (blob.type !== '' || !(blob instanceof File)) return blob.type;
	return mediaOf(extensionOf(blob.name))?.type ?? '';
};

/** The bytes as UTF-8 text, or nothing where they are not. */
export const textOf = (bytes: Uint8Array): string | undefined => {
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		return undefined;
	}
};

/** The PNG, JPEG, GIF or WebP the bytes are, by their header, and its size as drawn. */
export const rasterPictureOf = (bytes: Uint8Array): Picture | undefined => {
	const info = imageInfo(bytes);
	const type = info === undefined ? undefined : TAKEN[info.format];
	return info === undefined || type === undefined
		? undefined
		: { type, size: { width: info.width, height: info.height } };
};

/**
 * The picture the bytes are, by their header; or an SVG, for a file that says
 * it is one and whose text is one, at the size its root gives, or a size of
 * the app's own where it gives none in user units. `undefined` for anything
 * else.
 */
export const pictureOf = (bytes: Uint8Array, declared: string): Picture | undefined => {
	if (imageInfo(bytes) !== undefined) return rasterPictureOf(bytes);
	if (declared !== SVG_TYPE) return undefined;
	const text = textOf(bytes);
	if (text === undefined || !isDrawingText(text)) return undefined;
	return { type: SVG_TYPE, size: readDrawingSize(text) ?? DEFAULT_DRAWING_SIZE };
};

const CHUNK = 0x8000;

const base64Of = (bytes: Uint8Array): string =>
	btoa(
		Array.from({ length: Math.ceil(bytes.length / CHUNK) }, (_, index) =>
			String.fromCharCode(...bytes.subarray(index * CHUNK, (index + 1) * CHUNK))
		).join('')
	);

/** The bytes as a `data:` URL of `type`. */
export const dataUrlOf = (bytes: Uint8Array, type: string): string =>
	`data:${type};base64,${base64Of(bytes)}`;

/**
 * A file's name without its extension, where the kit's `extensionAt` says it
 * starts (never at a leading dot). A blob pasted has none.
 */
export const stemOf = (blob: Blob): string | undefined => {
	if (!(blob instanceof File)) return undefined;
	const name = blob.name.trim();
	const stem = name.slice(0, extensionAt(name)).trim();
	return stem === '' ? undefined : stem;
};
