import { DRAWING_NAMESPACE, SVG_NAMESPACE } from '@skysa/draw-core';
import { contentHash } from '@skysa/storage';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DrawingRecord } from '../../src/store/db.js';
import type * as Search from '../../src/store/search.js';
import { createDrawingSearch, type DrawingHit, SEARCH_LIMIT } from '../../src/store/search.js';
import type * as Words from '../../src/store/words.js';
import {
	forgetWords,
	knownWords,
	rememberWords,
	type SearchRow,
	searchRows,
} from '../../src/store/words.js';
import { freshDatabase } from '../support/db.js';

/**
 * Search over every drawing on the device (`store/search.ts`,
 * docs/decisions/0008-search.md): what it finds a drawing by, and in what
 * order; how it follows the drawings as they change; and the words it reads
 * for them (`store/words.ts`), kept by their text's hash.
 */

/** A drawing's text: a title, and words and layer names inside where they are given. */
const svgOf = (title: string, inner = ''): string =>
	`<svg xmlns="${SVG_NAMESPACE}" xmlns:draw="${DRAWING_NAMESPACE}"><title>${title}</title>${inner}</svg>`;

/** A row for the search, from a path and a text, as `searchRows` hands one. */
const rowOf = async (
	path: string,
	text: string,
	extra: Partial<DrawingRecord> = {}
): Promise<SearchRow> => {
	const title = /<title>([^<]*)<\/title>/.exec(text)?.[1] ?? '';
	return {
		drawing: {
			id: extra.id ?? path,
			connectionId: extra.connectionId ?? 'local',
			path,
			title,
			contentHash: await contentHash(text),
			dirty: 0,
			deletedLocally: 0,
			createdAt: 1,
			updatedAt: 1,
			...extra,
		},
		text,
	};
};

const names = (hits: readonly DrawingHit[]) => hits.map((hit) => hit.drawing.title);

/** The excerpt as it reads, the matched runs in brackets. */
const read = (hit: DrawingHit | undefined) =>
	hit?.excerpt.map((run) => (run.hit ? `[${run.text}]` : run.text)).join('');

beforeEach(() => {
	forgetWords();
});

describe('a drawing search', () => {
	it('finds a drawing by its name, its folder, its text and its layers’ names', async () => {
		const search = createDrawingSearch();
		await search.refresh([
			await rowOf('garden/beds.svg', svgOf('Raised beds')),
			await rowOf(
				'travel/map.svg',
				svgOf('Route', '<text>Lisbon <tspan>harbour</tspan></text>')
			),
			await rowOf(
				'house.svg',
				svgOf('Kitchen', '<g draw:kind="vector" draw:name="Cabinets"/>')
			),
		]);
		expect(names(search.find('raised'))).toEqual(['Raised beds']);
		expect(names(search.find('garden'))).toEqual(['Raised beds']);
		expect(names(search.find('harbour'))).toEqual(['Route']);
		expect(names(search.find('cabinets'))).toEqual(['Kitchen']);
		expect(search.find('nowhere')).toEqual([]);
	});

	it('matches as the user types, a prefix and a typo, every word asked', async () => {
		const search = createDrawingSearch();
		await search.refresh([
			await rowOf('a.svg', svgOf('Lighthouse at dusk')),
			await rowOf('b.svg', svgOf('Lighthouse at noon')),
		]);
		expect(names(search.find('light'))).toHaveLength(2);
		expect(names(search.find('lihgthouse dusk'))).toEqual(['Lighthouse at dusk']);
		expect(names(search.find('lighthouse dusk'))).toEqual(['Lighthouse at dusk']);
	});

	it('asks nothing of an empty or all-punctuation query', async () => {
		const search = createDrawingSearch();
		await search.refresh([await rowOf('a.svg', svgOf('Anything'))]);
		expect(search.find('')).toEqual([]);
		expect(search.find('  ')).toEqual([]);
		expect(search.find('—!?')).toEqual([]);
	});

	it('ranks a match in the name above one in the folder, and that above one in the text', async () => {
		const search = createDrawingSearch();
		await search.refresh([
			await rowOf('inside.svg', svgOf('First', '<text>harbour</text>')),
			await rowOf('harbour/folder.svg', svgOf('Second')),
			await rowOf('named.svg', svgOf('Harbour')),
		]);
		expect(names(search.find('harbour'))).toEqual(['Harbour', 'Second', 'First']);
	});

	it('puts the more recently changed first, of two that match alike', async () => {
		const search = createDrawingSearch();
		await search.refresh([
			await rowOf('old.svg', svgOf('Sketch'), { id: 'old', updatedAt: 1 }),
			await rowOf('new.svg', svgOf('Sketch'), { id: 'new', updatedAt: 2 }),
		]);
		expect(search.find('sketch').map((hit) => hit.drawing.id)).toEqual(['new', 'old']);
	});

	it('finds in every source, telling two drawings of one id apart', async () => {
		const search = createDrawingSearch();
		await search.refresh([
			await rowOf('a.svg', svgOf('Shared plan'), { id: 'same', connectionId: 'one' }),
			await rowOf('a.svg', svgOf('Shared plan'), { id: 'same', connectionId: 'two' }),
		]);
		expect(
			search
				.find('shared')
				.map((hit) => hit.drawing.connectionId)
				.sort()
		).toEqual(['one', 'two']);
	});

	it('cuts the excerpt from the drawing’s words, marking what matched', async () => {
		const search = createDrawingSearch();
		await search.refresh([
			await rowOf(
				'a.svg',
				svgOf('Notes', '<text>Meet at the old harbour wall at nine</text>')
			),
		]);
		expect(read(search.find('harb')[0])).toBe('…Meet at the old [harbour] wall at nine');
		expect(search.find('notes')[0]?.excerpt[0]).toEqual({ text: 'Notes', hit: true });
	});

	it('hands back one past the limit, so a list cut short can say so', async () => {
		const search = createDrawingSearch();
		const rows = await Promise.all(
			Array.from({ length: SEARCH_LIMIT + 10 }, (_, n) =>
				rowOf(`d${String(n)}.svg`, svgOf(`Tree ${String(n)}`))
			)
		);
		await search.refresh(rows);
		expect(search.find('tree')).toHaveLength(SEARCH_LIMIT + 1);
	});

	it('follows the drawings: a changed one indexed again, a gone one forgotten', async () => {
		const search = createDrawingSearch();
		const one = await rowOf('one.svg', svgOf('Before'), { id: 'one' });
		const two = await rowOf('two.svg', svgOf('Kept'), { id: 'two' });
		await search.refresh([one, two]);
		expect(names(search.find('before'))).toEqual(['Before']);

		await search.refresh([await rowOf('one.svg', svgOf('After'), { id: 'one' })]);
		expect(search.find('before')).toEqual([]);
		expect(names(search.find('after'))).toEqual(['After']);
		expect(search.find('kept')).toEqual([]);
	});

	it('finds a drawing moved to another folder under the folder it is in now', async () => {
		const search = createDrawingSearch();
		const text = svgOf('Moved');
		await search.refresh([await rowOf('first/moved.svg', text, { id: 'm' })]);
		await search.refresh([await rowOf('second/moved.svg', text, { id: 'm' })]);
		expect(search.find('first')).toEqual([]);
		expect(names(search.find('second'))).toEqual(['Moved']);
	});

	it('lets a later refresh take over from one still going, and the earlier lets go', async () => {
		const search = createDrawingSearch();
		const many = await Promise.all(
			Array.from({ length: 2_000 }, (_, n) =>
				rowOf(
					`d${String(n)}.svg`,
					svgOf(`Old ${String(n)}`, '<text>words</text>'.repeat(50))
				)
			)
		);
		const first = search.refresh(many);
		const second = search.refresh([await rowOf('new.svg', svgOf('New'))]);
		expect(await first).toBe(false);
		expect(await second).toBe(true);
		expect(names(search.find('new'))).toEqual(['New']);
	});

	it('finds a big drawing by its name at once, and by its words once they are read', async () => {
		const picture = 'A'.repeat(100 * 1024);
		const big = await rowOf(
			'big.svg',
			svgOf('Holiday', `<image href="data:image/png;base64,${picture}"/><text>Beach</text>`)
		);
		const search = createDrawingSearch();
		const onWords = vi.fn();
		const refreshed = search.refresh([big], onWords);
		// The first slice is taken before the refresh hands the thread back.
		expect(names(search.find('holiday'))).toEqual(['Holiday']);
		// Settled once it is indexed by its name, its words still to come.
		expect(await refreshed).toBe(true);
		expect(names(search.find('holiday'))).toEqual(['Holiday']);
		await vi.waitFor(() => {
			expect(onWords).toHaveBeenCalledTimes(1);
		});
		expect(names(search.find('beach'))).toEqual(['Holiday']);
		expect(knownWords(big.drawing.contentHash)).toBe('Holiday Beach');
	});

	it('tells no one of words where there were none to read, or a later refresh took over', async () => {
		const picture = 'A'.repeat(100 * 1024);
		const big = await rowOf('big.svg', svgOf('Big', `<image href="data:,${picture}"/>`));
		const search = createDrawingSearch();
		const small = vi.fn();
		expect(await search.refresh([await rowOf('a.svg', svgOf('Small'))], small)).toBe(true);
		const other = await rowOf('b.svg', svgOf('Later'));
		const overtaken = vi.fn();
		const later = vi.fn();
		const first = search.refresh([big], overtaken);
		const second = search.refresh([other], later);
		expect(await first).toBe(true);
		expect(await second).toBe(true);
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(small).not.toHaveBeenCalled();
		expect(overtaken).not.toHaveBeenCalled();
		expect(later).not.toHaveBeenCalled();
	});

	it('reads no text whose words it already has', async () => {
		const row = await rowOf('a.svg', svgOf('Known'));
		rememberWords(row.drawing.contentHash, 'Remembered words');
		const search = createDrawingSearch();
		await search.refresh([{ drawing: row.drawing }]);
		expect(names(search.find('remembered'))).toEqual(['Known']);
	});

	it('stops: a refresh going on lets go at its next slice', async () => {
		const search = createDrawingSearch();
		const many = await Promise.all(
			Array.from({ length: 2_000 }, (_, n) =>
				rowOf(
					`d${String(n)}.svg`,
					svgOf(`Old ${String(n)}`, '<text>words</text>'.repeat(50))
				)
			)
		);
		const refreshed = search.refresh(many);
		search.stop();
		expect(await refreshed).toBe(false);
	});
});

describe('the words kept', () => {
	it('lets the oldest go once there are too many', () => {
		const long = 'w'.repeat(600_000);
		rememberWords('h1', long);
		rememberWords('h2', long);
		rememberWords('h3', long);
		expect(knownWords('h1')).toBe(long);
		rememberWords('h4', long);
		expect(knownWords('h1')).toBeUndefined();
		expect(knownWords('h4')).toBe(long);
	});

	it('keeps the newest whatever its length', () => {
		rememberWords('huge', 'w'.repeat(3_000_000));
		expect(knownWords('huge')).toHaveLength(3_000_000);
	});
});

describe('a search opened again over more words than are kept', () => {
	it('finds every drawing by its words, however many were let go meanwhile', async () => {
		const db = freshDatabase();
		// Each drawing's words near core's most, 300 of them past what is kept.
		const count = 300;
		const rows = await Promise.all(
			Array.from({ length: count }, (_, n) =>
				rowOf(
					`d${String(n)}.svg`,
					svgOf(
						`D${String(n)}`,
						`<text>only${String(n)}here ${'lorem '.repeat(1300)}</text>`
					),
					{ id: `d${String(n)}` }
				)
			)
		);
		await db.drawings.bulkPut(rows.map((row) => ({ ...row.drawing, text: row.text ?? '' })));
		const lost = (search: ReturnType<typeof createDrawingSearch>) =>
			rows.filter(
				(row, n) =>
					!search
						.find(`only${String(n)}here`)
						.some((hit) => hit.drawing.id === row.drawing.id)
			).length;
		const opened = await Promise.all(
			[1, 2, 3].map(() => Promise.resolve(createDrawingSearch()))
		);
		const counts = await opened.reduce<Promise<number[]>>(async (before, search) => {
			const earlier = await before;
			expect(await search.refresh(await searchRows(db))).toBe(true);
			return [...earlier, lost(search)];
		}, Promise.resolve([]));
		expect(counts).toEqual([0, 0, 0]);
	});
});

describe('the drawings a search is handed', () => {
	it('are every live drawing in every source, each text only where its words are unknown', async () => {
		const db = freshDatabase();
		const known = await rowOf('known.svg', svgOf('Known'), { id: 'k', connectionId: 'one' });
		const unknown = await rowOf('new.svg', svgOf('New'), { id: 'n', connectionId: 'two' });
		const gone = await rowOf('gone.svg', svgOf('Gone'), { id: 'g', deletedLocally: 1 });
		await db.drawings.bulkPut(
			[known, unknown, gone].map((row) => ({ ...row.drawing, text: row.text ?? '' }))
		);
		rememberWords(known.drawing.contentHash, 'Known');
		const rows = await searchRows(db);
		expect(
			rows
				.map((row) => [
					row.drawing.id,
					row.text !== undefined,
					'text' in row.drawing,
					row.words,
				])
				.sort()
		).toEqual([
			['k', false, false, 'Known'],
			['n', true, false, undefined],
		]);
	});
});

/** The modules as a page that has just loaded them has them: no worker started, no words kept. */
const freshSearch = (): Promise<[typeof Search, typeof Words]> =>
	Promise.all([import('../../src/store/search.js'), import('../../src/store/words.js')]);

describe('a search whose words come from the worker', () => {
	it('reads a big drawing’s words there, one at a time', async () => {
		vi.resetModules();
		const posted: number[] = [];
		// A stand-in for `Worker`, answering each request a task later.
		const fakeWorker = () => {
			const listeners: ((event: MessageEvent) => void)[] = [];
			return {
				addEventListener: (type: string, listener: (event: MessageEvent) => void) => {
					if (type === 'message') listeners.push(listener);
				},
				postMessage: (request: { seq: number }) => {
					posted.push(request.seq);
					setTimeout(() => {
						const data = { seq: request.seq, words: 'From the worker' };
						listeners.forEach((listener) => {
							listener(new MessageEvent('message', { data }));
						});
					});
				},
				terminate: () => undefined,
			};
		};
		// A class whose constructor returns the fake, since `new` needs a constructor.
		vi.stubGlobal(
			'Worker',
			class {
				// eslint-disable-next-line functional/prefer-tacit -- `new` needs a constructor
				constructor() {
					return fakeWorker();
				}
			}
		);
		try {
			const [fresh, kept] = await freshSearch();
			const picture = 'A'.repeat(100 * 1024);
			const rows = await Promise.all(
				['One', 'Two'].map((title) =>
					rowOf(`${title}.svg`, svgOf(title, `<image href="data:,${picture}"/>`))
				)
			);
			const search = fresh.createDrawingSearch();
			const words = Promise.withResolvers<void>();
			expect(await search.refresh(rows, words.resolve)).toBe(true);
			await words.promise;
			expect(posted).toEqual([1, 2]);
			expect(
				search
					.find('worker')
					.map((hit) => hit.drawing.title)
					.sort()
			).toEqual(['One', 'Two']);
			expect(kept.knownWords(rows[0]?.drawing.contentHash ?? '')).toBe('From the worker');
		} finally {
			vi.unstubAllGlobals();
		}
	});
});
