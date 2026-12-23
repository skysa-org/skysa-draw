import { cell, parentPath } from '@skysa/storage';
import MiniSearch from 'minisearch';

import { handBack } from '../lib/timers.js';
import { drawingRef } from './db.js';
import { SLICE_MS } from './slices.js';
import { titleShown } from './titles.js';
import { type FoundDrawing, type SearchRow, wordsLater, wordsNow } from './words.js';

interface Indexed {
	readonly id: string;
	readonly name: string;
	readonly folder: string;
	readonly words: string;
}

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

const tokenize = MiniSearch.getDefault('tokenize') as (text: string) => string[];

const wordsOf = (query: string): string[] =>
	query
		.split(/\s+/)
		.filter((chunk) => chunk !== '')
		.flatMap((chunk) => {
			const pieces = tokenize(chunk).filter((word) => word !== '');
			const longer = pieces.filter((word) => word.length > 1);
			return pieces.length > 1 && longer.length > 0 ? longer : pieces;
		});

const literally = (term: string): string => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const BEFORE = 18;
const LENGTH = 135;

const ELLIPSIS = '…';

const INSIDE_A_WORD = /[\p{L}\p{N}]/u;

const matchesIn = (line: string, terms: readonly string[]): { at: number; text: string }[] => {
	const usable = [...terms]
		.filter((term) => term.length > 1)
		.sort((one, two) => two.length - one.length);
	if (usable.length === 0) return [];
	return [...line.matchAll(new RegExp(usable.map(literally).join('|'), 'giu'))]
		.filter((match) => !INSIDE_A_WORD.test(line.charAt(match.index - 1)))
		.map((match) => ({ at: match.index, text: match[0] }));
};

const whole = (line: string, at: number): number =>
	at > 0 && at < line.length && /[\uDC00-\uDFFF]/.test(line.charAt(at)) ? at - 1 : at;

const wordStart = (line: string, at: number, before: number): number => {
	if (at === 0) return 0;
	const space = line.indexOf(' ', at);
	return space >= 0 && space + 1 <= before ? space + 1 : at;
};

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

const folderOf = (drawing: FoundDrawing): string => parentPath(drawing.path);

export const createDrawingSearch = (): DrawingSearch => {
	const index = new MiniSearch<Indexed>({
		fields: ['name', 'folder', 'words'],
		storeFields: [],
	});
	const held = new Map<string, string>();
	const rows = new Map<string, FoundDrawing>();
	const words = new Map<string, string>();
	const generation = cell(0);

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

	const current = (row: SearchRow): boolean =>
		held.get(drawingRef(row.drawing)) === fingerprint(row.drawing, false);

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
		if (indexed && later.length > 0)
			void readLater(later, mine).then(
				(read) => {
					if (read) onWords?.();
				},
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
				prefix: true,
				fuzzy: 0.2,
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
		return [...hits]
			.sort(
				(one, two) => two.score - one.score || two.drawing.updatedAt - one.drawing.updatedAt
			)
			.slice(0, SEARCH_LIMIT + 1)
			.map((hit) => hitOf(hit.drawing, hit.words, hit.terms));
	};

	return { refresh, stop, find };
};
