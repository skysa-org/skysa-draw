import { hasExtension, type ImportFormat, startsWith } from './formats.js';
import { SVG_TYPE } from './picture.js';

const picture = () => import('./formats/picture.js').then((module) => module.convertPicture);

const looksLikeSvg = (head: Uint8Array): boolean => {
	const text = new TextDecoder('utf-8')
		.decode(head)
		.replace(/^\uFEFF/, '')
		.trimStart();
	return text.startsWith('<') && /<svg[\s>/]/.test(text);
};

const headText = (head: Uint8Array): string => new TextDecoder('latin1').decode(head);

const ascii = (marker: string): readonly number[] =>
	Array.from(marker, (character) => character.charCodeAt(0));

const PDF = ascii('%PDF-');
const POSTSCRIPT = ascii('%!PS');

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
		detects: (head) => startsWith(head, ascii('GIF8')),
		load: picture,
	},
	{
		id: 'webp',
		label: 'importing.formats.webp',
		extensions: ['webp'],
		types: ['image/webp'],
		detects: (head) => startsWith(head, ascii('RIFF')) && startsWith(head, ascii('WEBP'), 8),
		load: picture,
	},
	{
		id: 'psd',
		label: 'importing.formats.psd',
		extensions: ['psd', 'psb'],
		types: ['image/vnd.adobe.photoshop'],
		detects: (head) => startsWith(head, ascii('8BPS')),
		load: () => import('./formats/psd.js').then((module) => module.convertPsd),
	},
	{
		id: 'svg',
		label: 'importing.formats.svg',
		extensions: ['svg'],
		types: [SVG_TYPE],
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
