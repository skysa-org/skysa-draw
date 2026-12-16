import { cell, parentPath } from '@skysa/storage';
import MiniSearch from 'minisearch';

import { handBack } from '../lib/timers.js';
import { drawingRef } from './db.js';
import { SLICE_MS } from './slices.js';
import { titleShown } from './titles.js';
import { type FoundDrawing, type SearchRow, wordsLater, wordsNow } from './words.js';

/**
 * Search over every drawing this device holds, in every source, and nothing
 * else: no request, no provider API, no server index. The drawings are
 * already here, so search works offline like the rest of the app
 * (docs/ARCHITECTURE.md §7, "Search"; docs/decisions/0008-search.md).
 *
 * Ported from skysa-notes' `store/search.ts` (at 2e8d6a3), whose reasons
 * hold here as they were written: words indexed in memory by MiniSearch, since
 * IndexedDB finds a key's prefix and nothing inside a text; a module that
 * never touches the database, handed the drawings and told to agree with
 * them, so the caller decides when, and builds an index only while a search
 * is open; and the indexing done a slice at a time, a refresh begun while
 * another is going taking over from it.
 *
 * What is indexed is a drawing's name as it is shown, weighted most; the path
 * of the folder it is in; and its words (`store/words.ts`): the text in it,
 * and its layers' names. A big drawing's words are read in the worker, after
 * every other drawing is indexed, so its name is found at once and its words
 * a moment later, and typing waits for none of it.
 *
 * This module is loaded only when a search opens (`useDrawingSearch`), and
 * MiniSearch with it, so a page nobody searches never fetches either.
 */

/** The fields worth matching on. `id` is the drawing's `drawingRef`: an id names one only inside its source. */
interface Indexed {
	readonly id: string;
	readonly name: string;
	readonly folder: string;
	readonly words: string;
}

/**
 * What the index holds of a drawing, as a string to compare against: a row
 * whose fingerprint has not moved is left in place. `contentHash` decides the
 * words; the path and the title are the folder and the name. A drawing whose
 * words are still being read is held under another, so the refresh that has
 * them puts them in.
 *
 * The separator is written as an escape and must stay one: a literal NUL in
 * the source makes git call the file binary (`tests/noControlBytes.test.ts`).
 */
const fingerprint = (drawing: FoundDrawing, reading: boolean): string =>
	`${drawing.contentHash}\u0000${drawing.path}\u0000${drawing.title}${reading ? '\u0000reading' : ''}`;

/** A run of the excerpt, `hit` where it is what the query matched. */
export interface Excerpt {
	readonly text: string;
	readonly hit: boolean;
}

export interface DrawingHit {
	readonly drawing: FoundDrawing;
	/**
	 * A line of the drawing's words around the first match, or the start of
	 * them; empty for a drawing with none. Made the first time it is read,
	 * which is as its row is drawn, as notes' are.
	 */
	readonly excerpt: readonly Excerpt[];
}

/**
 * The most matches the list shows. `find` hands back one more, so the list
 * can tell a list cut short from one exactly this long.
 */
export const SEARCH_LIMIT = 50;

export interface DrawingSearch {
	/**
	 * Make the index agree with these drawings: whatever is not among them is
	 * forgotten, whatever has changed is indexed again, a slice at a time.
	 * True once every drawing is indexed, a big one whose words are not known
	 * yet by its name and folder; false where another refresh, or `stop`, came
	 * first. Until it settles `find` answers from what it has.
	 *
	 * The big drawings' words are read after that, in the worker, and
	 * `onWords` is told once they are all in, where there were any and no
	 * later refresh or `stop` came first: the answers are worth asking again.
	 */
	readonly refresh: (rows: readonly SearchRow[], onWords?: () => void) => Promise<boolean>;
	/** Let go of any refresh still going, at its next slice. */
	readonly stop: () => void;
	/** Best first, at most `SEARCH_LIMIT + 1`. An empty or all-punctuation query matches nothing. */
	readonly find: (query: string) => DrawingHit[];
}

/**
 * The tokenizer the corpus was indexed with, MiniSearch's default, so a query
 * is cut into the terms the index made.
 */
const tokenize = MiniSearch.getDefault('tokenize') as (text: string) => string[];

/**
 * The words of a query, as the words to ask about: what the user typed, cut
 * by the tokenizer, less a one-letter piece of a chunk the tokenizer broke up
 * (the `t` of "don't"), which with prefix matching matches nearly everything.
 * A chunk the user typed as one letter is kept: "plan b" narrows "plan".
 */
const wordsOf = (query: string): string[] =>
	query
		.split(/\s+/)
		.filter((chunk) => chunk !== '')
		.flatMap((chunk) => {
			const pieces = tokenize(chunk).filter((word) => word !== '');
			const longer = pieces.filter((word) => word.length > 1);
			return pieces.length > 1 && longer.length > 0 ? longer : pieces;
		});

/** Everything a regular expression reads as syntax, as literal characters. */
const literally = (term: string): string => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Characters of context before the match, and the length of the whole excerpt. */
const BEFORE = 18;
const LENGTH = 135;

const ELLIPSIS = '…';

/** A letter or a digit: what a word cannot start immediately after. */
const INSIDE_A_WORD = /[\p{L}\p{N}]/u;

/** Where in `line` the terms match, at the start of a word and longest first. */
const matchesIn = (line: string, terms: readonly string[]): { at: number; text: string }[] => {
	const usable = [...terms]
		.filter((term) => term.length > 1)
		.sort((one, two) => two.length - one.length);
	if (usable.length === 0) return [];
	return [...line.matchAll(new RegExp(usable.map(literally).join('|'), 'giu'))]
		.filter((match) => !INSIDE_A_WORD.test(line.charAt(match.index - 1)))
		.map((match) => ({ at: match.index, text: match[0] }));
};

/** A cut that would leave half of a surrogate pair, moved off it. */
const whole = (line: string, at: number): number =>
	at > 0 && at < line.length && /[\uDC00-\uDFFF]/.test(line.charAt(at)) ? at - 1 : at;

/** The start of the word `at` falls inside, moved forward, never past `before`. */
const wordStart = (line: string, at: number, before: number): number => {
	if (at === 0) return 0;
	const space = line.indexOf(' ', at);
	return space >= 0 && space + 1 <= before ? space + 1 : at;
};

/**
 * The words around their first match, in runs that matched and runs that did
 * not: data, not markup, so the component that draws them escapes nothing.
 * The terms are MiniSearch's, which are the words in the drawing a prefix or
 * a typo matched, not what was typed.
 */
const excerptOf = (line: string, terms: readonly string[]): Excerpt[] => {
	if (line === '') return [];
	const found = matchesIn(line, terms);
	const first = found[0];
	const from =
		first === undefined
			? 0
			: whole(line, wordStart(line, Math.max(0, first.at - BEFORE), first.at));
	const to = whole(line, Math.min(line.length, from + LENGTH));
	const inside = found.filter((match) => match.at >= from && match.at + match.text.length <= to);
	const runs = inside.reduce<Readonly<{ runs: Excerpt[]; at: number }>>(
		(built, match) => ({
			runs: [
				...built.runs,
				{ text: line.slice(built.at, match.at), hit: false },
				{ text: match.text, hit: true },
			],
			at: match.at + match.text.length,
		}),
		{ runs: [], at: from }
	);
	return [
		...(from > 0 ? [{ text: ELLIPSIS, hit: false }] : []),
		...[...runs.runs, { text: line.slice(runs.at, to), hit: false }].filter(
			(run) => run.text !== ''
		),
		...(to < line.length ? [{ text: ELLIPSIS, hit: false }] : []),
	];
};

/** A match, its excerpt made when it is first read and kept from then. */
const hitOf = (drawing: FoundDrawing, words: string, terms: readonly string[]): DrawingHit => {
	const made = cell<readonly Excerpt[] | undefined>(undefined);
	return {
		drawing,
		get excerpt() {
			made.current ??= excerptOf(words, terms);
			return made.current;
		},
	};
};

/** A folder's path as words: its folders' names, the slashes between them dropped by the tokenizer. */
const folderOf = (drawing: FoundDrawing): string => parentPath(drawing.path);

export const createDrawingSearch = (): DrawingSearch => {
	const index = new MiniSearch<Indexed>({
		fields: ['name', 'folder', 'words'],
		// The rows and the words are kept here, beside the index, so a hit is
		// handed back as the drawing, with its excerpt cut from its words.
		storeFields: [],
	});
	const held = new Map<string, string>();
	const rows = new Map<string, FoundDrawing>();
	const words = new Map<string, string>();
	/** Which refresh is going on: each, and `stop`, moves it on, and one left behind lets go. */
	const generation = cell(0);

	/** One drawing brought up to date in the index, `reading` while its words are still to come. */
	const take = (drawing: FoundDrawing, read: string, reading: boolean): void => {
		const ref = drawingRef(drawing);
		rows.set(ref, drawing);
		const now = fingerprint(drawing, reading);
		if (held.get(ref) === now) return;
		const entry: Indexed = {
			id: ref,
			name: titleShown(drawing.title),
			folder: folderOf(drawing),
			words: read,
		};
		if (held.has(ref)) index.replace(entry);
		else index.add(entry);
		words.set(ref, read);
		held.set(ref, now);
	};

	/** Whether a drawing is indexed as it is now, its words and all. */
	const current = (row: SearchRow): boolean =>
		held.get(drawingRef(row.drawing)) === fingerprint(row.drawing, false);

	/**
	 * The drawings from `from` on, a slice at a time, while refresh `mine` is
	 * the one going on. A big drawing whose words are not known yet is
	 * indexed by its name and folder, and put in `later` for the worker.
	 */
	const takeFrom = async (
		list: readonly SearchRow[],
		from: number,
		mine: number,
		later: SearchRow[]
	): Promise<boolean> => {
		const until = performance.now() + SLICE_MS;
		const next = cell(from);
		list.slice(from).some((row) => {
			if (!current(row)) {
				const read = wordsNow(row);
				// eslint-disable-next-line functional/immutable-data -- gathered by this refresh, and read once it is done
				if (read === undefined) later.push(row);
				take(row.drawing, read ?? '', read === undefined);
			}
			next.current += 1;
			return performance.now() >= until;
		});
		if (next.current >= list.length) return true;
		await handBack();
		if (generation.current !== mine) return false;
		return takeFrom(list, next.current, mine, later);
	};

	/**
	 * The big drawings' words, one at a time: each is a text of megabytes
	 * posted to the worker, and posted together they were all copied at once.
	 */
	const readLater = async (later: readonly SearchRow[], mine: number): Promise<boolean> => {
		const [row, ...rest] = later;
		if (row === undefined) return true;
		const read = await wordsLater(row);
		if (generation.current !== mine) return false;
		take(row.drawing, read, false);
		return readLater(rest, mine);
	};

	const refresh = async (list: readonly SearchRow[], onWords?: () => void): Promise<boolean> => {
		generation.current += 1;
		const mine = generation.current;
		const live = new Set(list.map((row) => drawingRef(row.drawing)));
		[...held.keys()]
			.filter((ref) => !live.has(ref))
			.forEach((ref) => {
				index.discard(ref);
				held.delete(ref);
				rows.delete(ref);
				words.delete(ref);
			});
		const later: SearchRow[] = [];
		const indexed = await takeFrom(list, 0, mine, later);
		// Not waited for: a name is found while the words of every big drawing
		// are read, and a save that refreshes again does not hold it back.
		if (indexed && later.length > 0)
			void readLater(later, mine).then(
				(read) => {
					if (read) onWords?.();
				},
				// The worker's words or the page's: a failure here leaves the
				// drawing found by its name, as it is until its words come.
				() => undefined
			);
		return indexed;
	};

	const stop = (): void => {
		generation.current += 1;
	};

	const find = (query: string): DrawingHit[] => {
		const asked = wordsOf(query);
		if (asked.length === 0) return [];
		const results = index.search(
			{ combineWith: 'AND', queries: asked },
			{
				// As-you-type: the last word is still being written. Fuzzy at a
				// fifth of the word's length catches a typo and a plural.
				prefix: true,
				fuzzy: 0.2,
				// A name is what the user is usually looking for; the folder
				// they put it in says where; a word in the drawing says least.
				boost: { name: 3, folder: 2 },
				combineWith: 'AND',
			}
		);
		const hits = results.flatMap((result) => {
			const ref = result.id as string;
			const drawing = rows.get(ref);
			return drawing === undefined
				? []
				: [
						{
							drawing,
							words: words.get(ref) ?? '',
							terms: result.terms,
							score: result.score,
						},
					];
		});
		return (
			[...hits]
				// Ties go to the most recently changed, as the list has them.
				.sort(
					(one, two) =>
						two.score - one.score || two.drawing.updatedAt - one.drawing.updatedAt
				)
				.slice(0, SEARCH_LIMIT + 1)
				.map((hit) => hitOf(hit.drawing, hit.words, hit.terms))
		);
	};

	return { refresh, stop, find };
};
