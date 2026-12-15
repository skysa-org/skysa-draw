import { hasExtension, type ImportFormat, startsWith } from './formats.js';
import { SVG_TYPE } from './picture.js';

/**
 * Every format a file can be opened from as a drawing, in the order they are
 * asked whether a file is theirs (`ImportFormat.detects`). To add one, write
 * its converter under `formats/`, loaded by a dynamic `import()` so that it
 * and what it needs are a chunk of their own, and give it an entry here and
 * its name in the catalog's `importing.formats`.
 */

/** A picture's converter, which the four raster formats share. */
const picture = () => import('./formats/picture.js').then((module) => module.convertPicture);

/**
 * Markup, after any byte-order mark and white space, with an `<svg` root tag
 * in its head: a prolog, a doctype or a comment may come first. Whether the
 * text is a drawing is the converter's to say; another XML file, which has no
 * `<svg`, is not taken for one.
 */
const looksLikeSvg = (head: Uint8Array): boolean => {
	// Not fatal: the head may end inside a character.
	const text = new TextDecoder('utf-8')
		.decode(head)
		.replace(/^\uFEFF/, '')
		.trimStart();
	return text.startsWith('<') && /<svg[\s>/]/.test(text);
};

export const IMPORT_FORMATS: readonly ImportFormat[] = [
	{
		id: 'png',
		label: 'importing.formats.png',
		extensions: ['png', 'apng'],
		types: ['image/png', 'image/apng'],
		detects: (head) => startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		load: picture,
	},
	{
		id: 'jpeg',
		label: 'importing.formats.jpeg',
		extensions: ['jpg', 'jpeg', 'jpe', 'jfif'],
		types: ['image/jpeg'],
		detects: (head) => startsWith(head, [0xff, 0xd8, 0xff]),
		load: picture,
	},
	{
		id: 'gif',
		label: 'importing.formats.gif',
		extensions: ['gif'],
		types: ['image/gif'],
		// GIF87a and GIF89a.
		detects: (head) => startsWith(head, [0x47, 0x49, 0x46, 0x38]),
		load: picture,
	},
	{
		id: 'webp',
		label: 'importing.formats.webp',
		extensions: ['webp'],
		types: ['image/webp'],
		// RIFF, a length, WEBP.
		detects: (head) =>
			startsWith(head, [0x52, 0x49, 0x46, 0x46]) &&
			startsWith(head, [0x57, 0x45, 0x42, 0x50], 8),
		load: picture,
	},
	{
		id: 'svg',
		label: 'importing.formats.svg',
		extensions: ['svg'],
		types: [SVG_TYPE],
		// By what the file says it is as well as by its text: an SVG's first
		// bytes may be a long comment or prolog.
		detects: (head, { name, declared }) =>
			declared === SVG_TYPE || hasExtension(name, ['svg']) || looksLikeSvg(head),
		load: () => import('./formats/svg.js').then((module) => module.convertSvg),
	},
];

/** The file picker's `accept`: every format's extensions and types. */
export const IMPORT_ACCEPT = IMPORT_FORMATS.flatMap((format) => [
	...format.extensions.map((extension) => `.${extension}`),
	...format.types,
]).join(',');
