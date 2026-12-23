import { DRAWING_EXTENSION, uniqueFilename } from '@skysa/draw-core';
import {
	basename,
	foldName,
	joinPath,
	normalizePath,
	parentPath,
	pathSegments,
	replaceBasename,
	ROOT,
} from '@skysa/storage';

/**
 * How two names are compared when the question is whether they are the same
 * file — which is the only question asked here.
 *
 * Case-folded and NFC-normalized, because that is what the providers do.
 * `Report.svg` and `report.svg` are two names in this app and one file on Drive,
 * on Dropbox and on macOS, and so are `café.svg` written as one codepoint and as
 * `e` with a combining accent. Neither is exotic: folder and file names arrive
 * from whatever wrote them, NFD is what a macOS file and an iOS share sheet
 * hand you, and a folder other tools write to is the entire premise.
 *
 * `foldName` is the kit's answer to that question, and the one core's
 * `uniqueFilename` compares with — imported rather than restated, because the check here guards
 * that renamer and the two have to agree. Every time a copy of this has drifted
 * from it, the check has been the half that failed open.
 *
 * The path is normalized too, since a row holds whatever path it was imported
 * with rather than one this app composed.
 */
export const foldPath = (path: string): string => foldName(normalizePath(path));

const stemOf = (filename: string): string =>
	foldName(filename).endsWith(DRAWING_EXTENSION)
		? filename.slice(0, -DRAWING_EXTENSION.length)
		: filename;

const occupied = (wanted: string, taken: Iterable<string>): boolean => {
	const folded = foldPath(wanted);
	return [...taken].some((each) => foldPath(each) === folded);
};

/**
 * A free filename in a folder, given the names already in it.
 *
 * The name is handed back untouched unless it collides: `uniqueFilename`
 * slugifies, and renaming somebody's `My Report.svg` to `my-report.svg` merely
 * because the folder around it moved would be a change to their file that
 * nothing asked for. A name that does collide is slugified, since that is what
 * choosing a new one means here — `My Report.svg` gives way to `my-report-2.svg`.
 */
export const freeName = (wanted: string, taken: Iterable<string>): string =>
	occupied(wanted, taken) ? uniqueFilename(stemOf(wanted), taken) : wanted;

/** The same question asked of a whole path, for callers that have one. */
export const freePath = (wanted: string, taken: Iterable<string>): string => {
	if (!occupied(wanted, taken)) return wanted;

	const folder = foldPath(parentPath(wanted));
	const siblings = [...taken]
		.filter((path) => foldPath(parentPath(path)) === folder)
		.map(basename);

	return replaceBasename(wanted, freeName(basename(wanted), siblings));
};

/**
 * The spelling a path takes in a source: each folder along it as the source
 * spells it, and as the first path through it spelled it where the source has
 * no such folder. Rows from two places can disagree about a folder's
 * spelling — `Work` and `work` — which is one directory on every provider.
 * `spellings`, folded path to spelling, is written to as it goes.
 */
export const respell = (spellings: Map<string, string>, path: string): string => {
	if (path === ROOT) return path;
	const known = spellings.get(foldPath(path));
	if (known !== undefined) return known;
	const spelled = joinPath(respell(spellings, parentPath(path)), basename(path));
	spellings.set(foldPath(path), spelled);
	return spelled;
};

/** The names of what `paths` holds directly in `folder`, the folder compared folded. */
export const namesIn = (paths: Iterable<string>, folder: string): string[] => {
	const wanted = foldPath(folder);
	return [...paths].filter((path) => foldPath(parentPath(path)) === wanted).map(basename);
};

/** How many folders deep a path is: `a/b.svg` is 2, the root 0. */
export const pathDepth = (path: string): number => pathSegments(path).length;
