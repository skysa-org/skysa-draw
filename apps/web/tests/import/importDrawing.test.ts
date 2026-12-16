import { isDrawingText, readDrawingId, readDrawingSize, readDrawingTitle } from '@skysa/draw-core';
import { describe, expect, it } from 'vitest';

import { type ImportFormat, ImportRefused } from '../../src/import/formats.js';
import { IMPORT_MAX_BYTES, importDrawing } from '../../src/import/importDrawing.js';
import type { DrawDatabase } from '../../src/store/db.js';
import { isLive } from '../../src/store/rowStates.js';
import { freshDatabase } from '../support/db.js';
import { fileOf, GIF, JPEG, PNG, SVG, WEBP } from './fixtures.js';

/**
 * A file opened as a drawing of its own (docs/ARCHITECTURE.md §7, "Import"):
 * made in the folder asked, by the format its bytes are, owed a write.
 */

const liveDrawings = async (db: DrawDatabase) => (await db.drawings.toArray()).filter(isLive);

/** A format of a test's own: its files start with `marker`, and its converter answers `converted`. */
const formatOf = (marker: number, converted: ImportFormat['load']): ImportFormat => ({
	id: `test-${String(marker)}`,
	label: 'importing.formats.png',
	extensions: [],
	types: [],
	detects: (head) => head[0] === marker,
	load: converted,
});

describe('importDrawing', () => {
	it.each([
		['png', PNG, 'Harbor.png', 'image/png', { width: 2, height: 2 }],
		['jpeg', JPEG, 'Harbor.jpg', 'image/jpeg', { width: 200, height: 100 }],
		['gif', GIF, 'Harbor.gif', 'image/gif', { width: 1, height: 1 }],
		['webp', WEBP, 'Harbor.webp', 'image/webp', { width: 1, height: 1 }],
	] as const)(
		'opens a %s as a drawing of its size, one raster layer named after the file holding its bytes',
		async (format, bytes, name, type, size) => {
			const db = freshDatabase();

			const outcome = await importDrawing(db, fileOf(bytes, name), { folderPath: 'Work' });

			if (!('made' in outcome)) throw new Error(`refused: ${outcome.refused}`);
			const { made } = outcome;
			expect(outcome.format).toBe(format);
			expect(outcome.lost).toEqual([]);
			expect(made.title).toBe('Harbor');
			expect(made.path).toBe('Work/harbor.svg');
			expect(made.dirty).toBe(1);
			expect(isDrawingText(made.text)).toBe(true);
			expect(readDrawingId(made.text)).toBe(made.id);
			expect(readDrawingTitle(made.text)).toBe('Harbor');
			expect(readDrawingSize(made.text)).toEqual(size);
			const href = /<image href="([^"]+)"/.exec(made.text)?.[1];
			expect(href).toBe(`data:${type};base64,${btoa(String.fromCharCode(...bytes))}`);
			expect(made.text).toContain('draw:kind="raster" draw:name="Harbor"');
			expect(await db.opQueue.where('drawingId').equals(made.id).toArray()).toEqual([
				expect.objectContaining({ op: 'write' }),
			]);
		}
	);

	it('keeps an SVG as it came, titled as it titles itself, with the drawing’s id written in', async () => {
		const db = freshDatabase();

		const outcome = await importDrawing(db, fileOf(SVG, 'dusk.svg', 'image/svg+xml'));

		if (!('made' in outcome)) throw new Error(`refused: ${outcome.refused}`);
		expect(outcome.format).toBe('svg');
		expect(outcome.made.title).toBe('Harbor at dusk');
		expect(outcome.made.text).toContain('<!-- Drawn elsewhere. -->');
		expect(outcome.made.text).toContain('<rect width="300" height="200" fill="navy"/>');
		expect(readDrawingId(outcome.made.text)).toBe(outcome.made.id);
	});

	it('refuses a file of no format it knows, and makes nothing', async () => {
		const db = freshDatabase();

		expect(await importDrawing(db, fileOf('just words', 'notes.txt', 'text/plain'))).toEqual({
			refused: 'unknown-format',
		});
		expect(await liveDrawings(db)).toEqual([]);
	});

	it('refuses a file that says it is a picture and is not one', async () => {
		const db = freshDatabase();

		expect(await importDrawing(db, fileOf('<svg', 'broken.svg', 'image/svg+xml'))).toEqual({
			refused: 'unreadable',
			format: 'svg',
		});
		expect(await liveDrawings(db)).toEqual([]);
	});

	it('refuses a file too large to hold, without reading it', async () => {
		const db = freshDatabase();
		const huge = { size: IMPORT_MAX_BYTES + 1 } as Blob;

		expect(await importDrawing(db, huge)).toEqual({ refused: 'too-large' });
	});

	it('hands on a converter’s refusal, and makes nothing', async () => {
		const db = freshDatabase();
		const old = formatOf(1, () =>
			Promise.resolve(() => Promise.reject(new ImportRefused('unsupported-version')))
		);

		expect(
			await importDrawing(db, fileOf(new Uint8Array([1]), 'a.old'), { formats: [old] })
		).toEqual({ refused: 'unsupported-version', format: 'test-1' });
		expect(await liveDrawings(db)).toEqual([]);
	});

	it('takes anything else a converter throws as a file it could not read', async () => {
		const db = freshDatabase();
		const broken = formatOf(1, () =>
			Promise.resolve(() => Promise.reject(new TypeError('oops')))
		);

		expect(
			await importDrawing(db, fileOf(new Uint8Array([1]), 'a.old'), { formats: [broken] })
		).toEqual({ refused: 'unreadable', format: 'test-1' });
	});

	it('writes a converter’s layers as a drawing, and hands on what it says was lost', async () => {
		const db = freshDatabase();
		const lossy = formatOf(2, () =>
			Promise.resolve(() =>
				Promise.resolve({
					size: { width: 4, height: 3 },
					layers: [{ kind: 'vector' as const, name: 'Ink', body: '<circle r="1"/>' }],
					lost: ['textRasterized' as const],
				})
			)
		);

		const outcome = await importDrawing(db, fileOf(new Uint8Array([2]), 'Plan.lossy'), {
			formats: [lossy],
		});

		if (!('made' in outcome)) throw new Error(`refused: ${outcome.refused}`);
		expect(outcome.lost).toEqual(['textRasterized']);
		expect(outcome.made.title).toBe('Plan');
		expect(readDrawingSize(outcome.made.text)).toEqual({ width: 4, height: 3 });
		expect(outcome.made.text).toContain('draw:name="Ink"><circle r="1"/></g>');
	});

	it('makes a drawing of each artboard of a file of several, titled by the file and the artboard', async () => {
		const db = freshDatabase();
		const board = (number: number, name?: string) => ({
			size: { width: 10 * number, height: 5 },
			layers: [{ kind: 'vector' as const, body: `<circle r="${String(number)}"/>` }],
			artboard: { number, ...(name === undefined ? {} : { name }) },
		});
		const boards = formatOf(3, () =>
			Promise.resolve(() =>
				Promise.resolve({
					drawings: [
						{ ...board(1), lost: ['pagesDropped' as const] },
						{ ...board(2, ' Cover '), lost: ['textOutlined' as const] },
						board(3),
					] as const,
				})
			)
		);

		const outcome = await importDrawing(db, fileOf(new Uint8Array([3]), 'Plan.boards'), {
			folderPath: 'Work',
			formats: [boards],
		});

		if (!('made' in outcome)) throw new Error(`refused: ${outcome.refused}`);
		// The first is the one opened.
		expect(outcome.made.title).toBe('Plan – Artboard 1');
		expect(outcome.lost).toEqual(['pagesDropped']);
		expect(outcome.more.map(({ made, lost }) => [made.title, lost])).toEqual([
			['Plan – Cover', ['textOutlined']],
			['Plan – Artboard 3', []],
		]);
		const all = [outcome.made, ...outcome.more.map((each) => each.made)];
		expect(all.map((made) => readDrawingSize(made.text))).toEqual([
			{ width: 10, height: 5 },
			{ width: 20, height: 5 },
			{ width: 30, height: 5 },
		]);
		expect(new Set(all.map((made) => made.path)).size).toBe(3);
		expect(all.every((made) => made.path.startsWith('Work/'))).toBe(true);
		expect(await liveDrawings(db)).toHaveLength(3);
	});

	it('keeps the drawings it made before one it could not make, and says the rest were left out', async () => {
		const db = freshDatabase();
		const board = (number: number) => ({
			size: { width: 10, height: 5 },
			layers: [],
			artboard: { number },
		});
		const boards = formatOf(6, () =>
			Promise.resolve(() =>
				Promise.resolve({ drawings: [board(1), board(2), board(3)] as const })
			)
		);
		// The store refuses the second artboard's drawing, as a full disk would.
		db.drawings.hook('creating', (_, record) => {
			if (record.title.endsWith('Artboard 2')) throw new Error('full');
		});

		const outcome = await importDrawing(db, fileOf(new Uint8Array([6]), 'Plan.boards'), {
			formats: [boards],
		});

		if (!('made' in outcome)) throw new Error(`refused: ${outcome.refused}`);
		expect(outcome.made.title).toBe('Plan – Artboard 1');
		expect(outcome.lost).toEqual(['drawingsNotMade']);
		// None made after the one that could not be: each made once, and none twice.
		expect(outcome.more).toEqual([]);
		expect((await liveDrawings(db)).map((made) => made.title)).toEqual(['Plan – Artboard 1']);
	});

	it('is refused where it could make none of its drawings', async () => {
		const db = freshDatabase();
		const boards = formatOf(7, () =>
			Promise.resolve(() =>
				Promise.resolve({
					drawings: [
						{ size: { width: 10, height: 5 }, layers: [], artboard: { number: 1 } },
					] as const,
				})
			)
		);
		db.drawings.hook('creating', () => {
			throw new Error('full');
		});

		const outcome = await importDrawing(db, fileOf(new Uint8Array([7]), 'Plan.boards'), {
			formats: [boards],
		});

		expect(outcome).toEqual({ refused: 'unreadable', format: 'test-7' });
		expect(await liveDrawings(db)).toEqual([]);
	});

	it('makes a drawing of one artboard titled as the file is', async () => {
		const db = freshDatabase();
		const single = formatOf(4, () =>
			Promise.resolve(() =>
				Promise.resolve({ size: { width: 4, height: 3 }, layers: [], title: 'Harbor' })
			)
		);

		const outcome = await importDrawing(db, fileOf(new Uint8Array([4]), 'Plan.one'), {
			formats: [single],
		});

		if (!('made' in outcome)) throw new Error(`refused: ${outcome.refused}`);
		expect(outcome.made.title).toBe('Harbor');
		expect(outcome.more).toEqual([]);
	});

	it('gives an SVG a new id where its own is held in the source, live or deleted', async () => {
		const db = freshDatabase();
		const owned = SVG.replace(
			'<svg ',
			'<svg xmlns:draw="https://skysa.org/draw/1" draw:id="kept-id" '
		);

		const first = await importDrawing(db, fileOf(owned, 'Harbor.svg'));
		const second = await importDrawing(db, fileOf(owned, 'Harbor.svg'));

		if (!('made' in first) || !('made' in second)) throw new Error('refused');
		expect(first.made.id).toBe('kept-id');
		expect(second.made.id).not.toBe('kept-id');
		expect(readDrawingId(second.made.text)).toBe(second.made.id);
		expect(await liveDrawings(db)).toHaveLength(2);
	});
});
