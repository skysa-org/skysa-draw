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

/** The head's bytes as text, one character a byte, for the markers a format writes in its first lines. */
const headText = (head: Uint8Array): string => new TextDecoder('latin1').decode(head);

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const POSTSCRIPT = [0x25, 0x21, 0x50, 0x53]; // %!PS

/**
 * An Illustrator file: since Illustrator 9 a PDF, named `.ai` or saying in its
 * first bytes that Illustrator made it (its creator, or the key of its private
 * data); before that PostScript, which its converter refuses as a version the
 * app cannot read. Asked before any PDF, whose files these also are.
 */
const isIllustrator = (head: Uint8Array, name: string | undefined): boolean => {
	if (startsWith(head, PDF)) {
		return hasExtension(name, ['ai']) || /Illustrator|AIPrivateData/.test(headText(head));
	}
	if (startsWith(head, POSTSCRIPT)) {
		return (
			hasExtension(name, ['ai']) || /%%Creator: ?Adobe Illustrator|%AI\d/.test(headText(head))
		);
	}
	return false;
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
		id: 'psd',
		label: 'importing.formats.psd',
		extensions: ['psd', 'psb'],
		types: ['image/vnd.adobe.photoshop'],
		// `8BPS`; the version after it, 1 for a PSD and 2 for a PSB, is the
		// converter's to read, so that a later one is refused as one.
		detects: (head) => startsWith(head, [0x38, 0x42, 0x50, 0x53]),
		load: () => import('./formats/psd.js').then((module) => module.convertPsd),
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
	{
		id: 'ai',
		label: 'importing.formats.ai',
		extensions: ['ai'],
		types: ['application/illustrator'],
		detects: (head, { name }) => isIllustrator(head, name),
		load: () => import('./formats/ai.js').then((module) => module.convertIllustrator),
	},
];

/** The file picker's `accept`: every format's extensions and types. */
export const IMPORT_ACCEPT = IMPORT_FORMATS.flatMap((format) => [
	...format.extensions.map((extension) => `.${extension}`),
	...format.types,
]).join(',');
