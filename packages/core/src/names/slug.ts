import {
	type Caps,
	cut,
	extensionAt,
	extensionForType,
	fitBytes,
	foldName,
	isImageExtension,
	MAX_NAME_BYTES,
} from '@skysa/storage';

import { DRAWING_EXTENSION } from '../config.js';
import { isDrawingName } from './drawings.js';

const UNSAFE = /[/\\:*?"<>|#%{}^[\]`~$&+=;@!'()]/g;

// eslint-disable-next-line no-control-regex -- these control characters are what the pattern finds
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

const LONE_SURROGATE = /\p{Surrogate}/gu;

// https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file
// https://support.microsoft.com/en-us/office/restrictions-and-limitations-in-onedrive-and-sharepoint-64883a5d-228e-48f5-b3d2-eb39e07630fa
const RESERVED_ON_WINDOWS_AND_ONEDRIVE = /^(con|prn|aux|nul|(?:com|lpt)[0-9\u00b9\u00b2\u00b3])$/i;

/** Filename for a drawing with no usable title yet. */
export const UNTITLED_SLUG = 'untitled';

const MAX_SLUG_CODE_POINTS = 120;
const CONFLICT_SUFFIX_BYTES = ' (conflict 2026-09-15T14-32)'.length;
const COUNTER_BYTES = '-999'.length;
const MAX_SLUG_BYTES =
	MAX_NAME_BYTES - CONFLICT_SUFFIX_BYTES - DRAWING_EXTENSION.length - 2 * COUNTER_BYTES;

const SLUG_CAPS: Caps = { points: MAX_SLUG_CODE_POINTS, bytes: MAX_SLUG_BYTES };

const truncate = (text: string): string => cut(text, SLUG_CAPS);

const toSlug = (title: string): string =>
	truncate(
		title
			.normalize('NFC')
			.toLowerCase()
			.replace(LONE_SURROGATE, ' ')
			.replace(CONTROL, ' ')
			.replace(UNSAFE, ' ')
			.replace(/[\s._,-]+/g, '-')
			.replace(/^[-.\s]+|[-.\s]+$/g, '')
	).replace(/-+$/, '');

export const slugify = (title: string): string => {
	const slug = toSlug(title);
	if (slug === '') return UNTITLED_SLUG;
	return RESERVED_ON_WINDOWS_AND_ONEDRIVE.test(slug) ? `${slug}-drawing` : slug;
};

/**
 * Folder names are the folder names the user typed, and every provider
 * accepts spaces and capitals in a directory name — so unlike a drawing filename,
 * which is derived from a title, this only removes what would actually break.
 * See docs/ARCHITECTURE.md §3.
 *
 * `unnamed` is the name for one with nothing usable in it: a word in the
 * user's language, which the app gives (docs/ARCHITECTURE.md §7, "The app's
 * words").
 */
export const sanitizeFolderName = (name: string, unnamed = 'Untitled'): string => {
	const cleaned = truncate(
		name
			.normalize('NFC')
			.replace(LONE_SURROGATE, ' ')
			.replace(CONTROL, ' ')
			.replace(UNSAFE, ' ')
			.replace(/\s+/g, ' ')
			.replace(/^[.\s]+|[.\s]+$/g, '')
	).replace(/[.\s]+$/, '');

	if (cleaned === '') return unnamed;
	return RESERVED_ON_WINDOWS_AND_ONEDRIVE.test(cleaned) ? `${cleaned} folder` : cleaned;
};

/** The filename for a drawing with this title, extension included. */
export const drawingFilename = (title: string): string => `${slugify(title)}${DRAWING_EXTENSION}`;

const nextFreeName = (base: string, used: ReadonlySet<string>, n: number): string => {
	const candidate = n === 1 ? `${base}${DRAWING_EXTENSION}` : `${base}-${n}${DRAWING_EXTENSION}`;
	return used.has(foldName(candidate)) ? nextFreeName(base, used, n + 1) : candidate;
};

export const uniqueFilename = (title: string, taken: Iterable<string>): string =>
	nextFreeName(slugify(title), new Set([...taken].map(foldName)), 1);

const keptStem = (stem: string): string =>
	stem
		.normalize('NFC')
		.replace(LONE_SURROGATE, ' ')
		.replace(CONTROL, ' ')
		.replace(UNSAFE, ' ')
		.replace(/\s+/g, ' ')
		.trim();

const HYPHEN_AND_LONGEST_HASH_BYTES = '-'.length + 16;
const DOT_AND_LONGEST_EXTENSION_BYTES = '.'.length + 16;
const ATTACHMENT_STEM_BYTES =
	MAX_NAME_BYTES -
	CONFLICT_SUFFIX_BYTES -
	COUNTER_BYTES -
	HYPHEN_AND_LONGEST_HASH_BYTES -
	DOT_AND_LONGEST_EXTENSION_BYTES;

/**
 * The name a file is stored under beside a drawing: `<slug of its name>-<hash>.<ext>`
 * — `q3-report-3f9a1c2b.pdf` — or `pasted-image-3f9a1c2b.png` for a picture
 * from the clipboard, whose own name (`image.png`) says nothing; a file that is
 * not a picture keeps its name however it arrived. `hash` is the hex of the
 * file's SHA-256 (`bytesHash`); its first eight characters name it, or up to
 * sixteen (`hashLength`) where eight are already taken by a different file.
 * Anything else is a `RangeError`: the hash goes into a path, and a longer one
 * would eat the room a conflict suffix is promised.
 *
 * Stamped with the content (docs/ARCHITECTURE.md §3, #187): the same file
 * added twice, or on two devices, is one name and one file, and a name that is
 * taken by a file of another size is the rare case rather than the common one.
 * The name the user knows the file by is in the link, not here, so nothing is
 * renamed when they rename it there.
 *
 * The extension is the name's own, folded, where it is plain letters and
 * digits, and from `type` where it is not. `undefined` for `.svg`: a file by
 * that name is a drawing to every device that pulls it.
 *
 * `kept`: the stem as the user gave it (`keptStem`) rather than its slug, for
 * a file known by the name it is stored under — a clipboard item, which has
 * no link to hold its name (2026-10-14).
 */
export const attachmentName = ({
	name,
	hash,
	type = '',
	pasted = false,
	hashLength = 8,
	kept = false,
}: {
	name: string;
	hash: string;
	type?: string;
	pasted?: boolean;
	hashLength?: number;
	kept?: boolean;
}): string | undefined => {
	if (!Number.isInteger(hashLength) || hashLength < 8 || hashLength > 16) {
		throw new RangeError(
			`an attachment's name takes 8 to 16 hex of its hash, not ${hashLength}`
		);
	}
	if (!new RegExp(`^[0-9a-f]{${hashLength},}$`, 'i').test(hash)) {
		throw new RangeError('an attachment is named by the hex of its hash');
	}
	const at = extensionAt(name);
	const own = foldName(name.slice(at + 1));
	const media = type.split(';')[0]?.trim().toLowerCase() ?? '';
	const extension = /^[a-z0-9]{1,16}$/.test(own) ? own : (extensionForType(media) ?? 'bin');
	if (`.${extension}` === DRAWING_EXTENSION) return undefined;

	const nameless = pasted && isImageExtension(extension);
	const given = nameless ? '' : name.slice(0, at);
	const fitted = fitBytes(kept ? keptStem(given) : toSlug(given), ATTACHMENT_STEM_BYTES);
	const stem =
		fitted.replace(kept ? /\s+$/ : /-+$/, '') || (nameless ? 'pasted-image' : 'attachment');
	return `${stem}-${hash.slice(0, hashLength).toLowerCase()}.${extension}`;
};

/**
 * What a drawing is called where its file does not say (`readDrawingTitle` in
 * `drawing/document.ts`): the filename's stem, its hyphens read as the spaces
 * `slugify` made them from. `2026-q3-logo.svg` is "2026 q3 logo".
 */
export const titleFromFilename = (filename: string): string => {
	const stem = isDrawingName(filename) ? filename.slice(0, -DRAWING_EXTENSION.length) : filename;
	return stem.replace(/-+/g, ' ').trim();
};
