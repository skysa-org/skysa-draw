import { searchableText } from '@skysa/draw-core';
import { cell } from '@skysa/storage';

import type { DrawDatabase, DrawingRecord } from './db.js';
import { offThread, readWords } from './digest.js';
import { isLive } from './rowStates.js';

/**
 * A drawing's words as search reads them (`searchableText` in core,
 * docs/decisions/0008-search.md), kept on this page by the hash of the text
 * they were read from, so that a drawing is read once, not each time the
 * search field takes the cursor, and a search opened again over a library
 * nobody has changed reads no drawing's text at all.
 *
 * By hash, not by drawing: the hash is what says the text is the same, and
 * two drawings that are one file, copied from one source to another, are read
 * once. Kept in memory and nowhere else — words are a copy of what the
 * drawings say, and the drawings are already on the device — and held to
 * `KEPT_CHARACTERS`, the oldest let go first.
 */

/** A drawing as search holds it: everything the row says but its text. */
export type FoundDrawing = Omit<DrawingRecord, 'text'>;

/**
 * A drawing handed to the search: the row less its text, and either its
 * words, where they were known here as it was read, or its text, to read them
 * from, so that a search held open holds no drawing's text once it has read
 * it. The words are taken as the row is read, not looked up later: by then
 * reading other drawings may have let them go (`KEPT_CHARACTERS`), and a row
 * with neither would be indexed with no words until its text changed.
 */
export interface SearchRow {
	readonly drawing: FoundDrawing;
	readonly text?: string;
	readonly words?: string;
}

/**
 * The most characters of words kept, across every drawing: a few hundred
 * drawings' worth at core's most for one (`MAX_SEARCHABLE_TEXT`), and most
 * drawings have a title and a few layer names.
 */
const KEPT_CHARACTERS = 2_000_000;

const known = new Map<string, string>();
const keptCharacters = cell(0);

/** The words read from the text whose hash is `hash`, where they are known here. */
export const knownWords = (hash: string): string | undefined => known.get(hash);

/** Words read, kept by their text's hash; the oldest let go while there are too many. */
export const rememberWords = (hash: string, words: string): void => {
	if (known.has(hash)) return;
	known.set(hash, words);
	keptCharacters.current += words.length + hash.length;
	if (keptCharacters.current <= KEPT_CHARACTERS) return;
	// The newest, just kept, is never let go, however long it is.
	[...known.keys()]
		.filter((_, at) => at < known.size - 1)
		.some((oldest) => {
			if (keptCharacters.current <= KEPT_CHARACTERS) return true;
			keptCharacters.current -= (known.get(oldest)?.length ?? 0) + oldest.length;
			known.delete(oldest);
			return false;
		});
};

/** Every word kept here forgotten: for a test, which starts from none. */
export const forgetWords = (): void => {
	known.clear();
	keptCharacters.current = 0;
};

/**
 * A drawing's words where they can be had at once: known, or read here from
 * a text small enough (`offThread`). `undefined` for a big text, which is read
 * in the worker (`wordsLater`); `''` where there is no text to read, as for
 * one whose words were let go between the read and this.
 */
export const wordsNow = (row: SearchRow): string | undefined => {
	const kept = row.words ?? knownWords(row.drawing.contentHash);
	if (kept !== undefined) return kept;
	if (row.text === undefined) return '';
	if (offThread(row.text)) return undefined;
	return wordsRead(row.drawing.contentHash, searchableText(row.text));
};

/** A big drawing's words, read in the worker where there is one, and kept. */
export const wordsLater = async (row: SearchRow): Promise<string> => {
	const kept = row.words ?? knownWords(row.drawing.contentHash);
	if (kept !== undefined || row.text === undefined) return kept ?? '';
	return wordsRead(row.drawing.contentHash, await readWords(row.text));
};

/** Words just read, kept, and handed on. */
const wordsRead = (hash: string, words: string): string => {
	rememberWords(hash, words);
	return words;
};

/**
 * Every live drawing on the device, in every source, as the search is handed
 * them (`SearchRow`): the rows read whole, as IndexedDB has no way to read
 * part of one, and each text let go here unless its words are still to be
 * read, the words known taken in its place (`SearchRow`).
 */
export const searchRows = async (db: Pick<DrawDatabase, 'drawings'>): Promise<SearchRow[]> =>
	(await db.drawings.toArray()).filter(isLive).map(({ text, ...drawing }) => {
		const words = knownWords(drawing.contentHash);
		return words === undefined ? { drawing, text } : { drawing, words };
	});
