import { normalizePath, ROOT } from '@skysa/storage';
import { defaultParseSearch, defaultStringifySearch } from '@tanstack/react-router';

/**
 * Where the user is — which source, which folder in it, and which drawing is
 * open — as the URL's hash carries it (docs/ARCHITECTURE.md §7, "Where the
 * user is, in the URL"; docs/decisions/0010-the-address-and-thumbnails.md).
 * A fragment never reaches the server, so neither do the folders' names.
 *
 * The hash is the source's id, then the folder's path between slashes, then
 * the drawing's id, each name escaped on its own:
 *
 * - `#c1/Work/Projects/` — the folder `Work/Projects` of the source `c1`;
 * - `#c1/Work/Projects/<id>` — the drawing `<id>` open over that folder,
 *   which need not be the folder it is in (a drawing chosen from a group
 *   inside opens where the list is, decisions/0007-folders.md);
 * - `#c1/` — All drawings, the top of the source; `#c1/<id>` a drawing open over it;
 * - `#c1` — the source, and no place in it: the folder open last there opens
 *   (`useOpenPlace`), as for a source shown by its tab;
 * - `#/Work/` — a place with no source, the one showing: what a link from
 *   before the hash is turned into (`legacyAddress`), and what an address
 *   typed by hand may say; the source showing is written in at once.
 *
 * A drawing's id is the last name, after the folder's closing slash, so no
 * folder name can be read as an id, and no id as a folder.
 */

/** Where the user is, as far as the hash says. */
export interface Place {
	/** The source's connection id; the one showing where the hash names none. */
	readonly source?: string | undefined;
	/** The open folder's path, `ROOT` for All drawings; `undefined` where the hash names no folder. */
	readonly folder?: string | undefined;
	/** The open drawing's id. */
	readonly drawing?: string | undefined;
}

/** A name as the hash writes it: escaped, so a `/`, a `#` or a `%` in it stays in it. */
const spell = encodeURIComponent;

/** A folder's path as the hash writes it: `/` for the top, `/Work/Projects/` for a folder. */
const spellFolder = (folder: string): string =>
	folder === ROOT ? '/' : `/${folder.split('/').map(spell).join('/')}/`;

/**
 * The hash, without its `#`, for a place: `''` for none. A drawing with no
 * folder is a drawing open over All drawings.
 */
export const placeHash = ({ source, folder, drawing }: Place): string => {
	const head = source === undefined ? '' : spell(source);
	if (folder === undefined && drawing === undefined) return head;
	return `${head}${spellFolder(folder ?? ROOT)}${drawing === undefined ? '' : spell(drawing)}`;
};

/** Each name in a part of the hash, unescaped, or `undefined` for a broken escape. */
const unspell = (names: readonly string[]): readonly string[] | undefined => {
	try {
		return names.map(decodeURIComponent);
	} catch {
		return undefined;
	}
};

/** A name a folder's path cannot have: empty, or a step up or in place. */
const notAName = (name: string): boolean => name === '' || name === '.' || name === '..';

/**
 * What a hash names, read back: `{}` for nothing, and for anything that is not
 * a place as `placeHash` writes it — an anchor of no meaning here, a broken
 * escape, an empty or a dotted folder name — the source alone, if it has one.
 * Read from the href exactly as written (`fragmentOf`), not the router's
 * `hash`, which it decodes.
 */
export const readPlaceHash = (fragment: string): Place => {
	if (fragment === '') return {};
	const slash = fragment.indexOf('/');
	const [head] = unspell([slash === -1 ? fragment : fragment.slice(0, slash)]) ?? [];
	const source = head === undefined || head === '' ? undefined : head;
	const sourceOnly: Place = source === undefined ? {} : { source };
	if (slash === -1) return sourceOnly;
	const names = unspell(fragment.slice(slash + 1).split('/'));
	if (names === undefined) return sourceOnly;
	const folders = names.slice(0, -1);
	const last = names.at(-1) ?? '';
	if (folders.some(notAName)) return sourceOnly;
	return {
		...sourceOnly,
		folder: folders.join('/'),
		...(last === '' ? {} : { drawing: last }),
	};
};

/** The fragment of an href, without its `#`, exactly as it is written. */
export const fragmentOf = (href: string): string => {
	const at = href.indexOf('#');
	return at === -1 ? '' : href.slice(at + 1);
};

/** Whether a place names a folder or a drawing, rather than a source alone or nothing. */
export const namesPlace = (place: Place): boolean =>
	place.folder !== undefined || place.drawing !== undefined;

/** The query's value as a string: the router writes one that reads as a number in quotes, a hand may not. */
const asText = (value: unknown): string | undefined =>
	typeof value === 'string'
		? value
		: typeof value === 'number' || typeof value === 'boolean'
			? String(value)
			: undefined;

/**
 * The address a link from before the hash goes to: `?f=<folder>&d=<id>` taken
 * out of the query, which the router wrote, and the place written into the
 * hash with no source, so the one showing has it, every other key of the
 * query kept as it was (`?enter=code`, `?connect=…`). `undefined` where the
 * query has neither, so it is done once: the address it gives has neither.
 * A hash already there wins, and the two keys only go.
 */
export const legacyAddress = (href: string): string | undefined => {
	const url = new URL(href, 'http://app.invalid');
	const { f, d, ...rest }: Record<string, unknown> = defaultParseSearch(url.search);
	if (f === undefined && d === undefined) return undefined;
	const folder = asText(f);
	const drawing = asText(d);
	const hash =
		url.hash === ''
			? placeHash({
					folder: folder === undefined ? undefined : normalizePath(folder),
					drawing,
				})
			: url.hash.slice(1);
	return `${url.pathname}${defaultStringifySearch(rest)}${hash === '' ? '' : `#${hash}`}`;
};

/**
 * Before the router reads the address: a link or a bookmark from before the
 * hash, `?f=&d=`, put in place of the entry in the hash's form, with the
 * history's own `replaceState`, so it opens what it named and Back does not
 * come to it again.
 */
export const upgradeLegacyAddress = (
	win: Pick<Window, 'location' | 'history'> = window
): boolean => {
	const next = legacyAddress(win.location.href);
	if (next === undefined) return false;
	win.history.replaceState(win.history.state, '', next);
	return true;
};
