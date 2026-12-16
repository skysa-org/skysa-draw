import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useOpenDrawing } from '../../src/drawing/useOpenDrawing.js';
import {
	abandonImport,
	bindConnection,
	detachConnection,
	finishImport,
} from '../../src/store/connection.js';
import { db, drawingRef, LOCAL_CONNECTION_ID } from '../../src/store/db.js';
import { createDrawing, deleteDrawing, saveDrawing } from '../../src/store/drawings.js';
import { useRecentDrawings } from '../../src/store/hooks.js';
import {
	carryRecent,
	forgetRecentOf,
	getRecentKeys,
	listRecentDrawings,
	RECENT_KEPT,
	RECENT_SHOWN,
	rememberRecent,
} from '../../src/store/recentDrawings.js';
import { freshDatabase } from '../support/db.js';
import { svgOf } from '../support/drawingRows.js';

/**
 * The drawings opened lately on this device (`store/recentDrawings.ts`,
 * docs/decisions/0008-search.md): newest first, each once, kept in prefs,
 * and listed for the empty search field less what is gone and what is on
 * screen.
 */

describe('the drawings opened lately', () => {
	it('puts the one opened at the head, each once', async () => {
		await rememberRecent(db, 'a', '1');
		await rememberRecent(db, 'a', '2');
		await rememberRecent(db, 'b', '1');
		await rememberRecent(db, 'a', '1');
		expect(await getRecentKeys(db)).toEqual([
			['a', '1'],
			['b', '1'],
			['a', '2'],
		]);
	});

	it('keeps no more than it may', async () => {
		await Array.from({ length: RECENT_KEPT + 5 }, (_, n) => String(n)).reduce(
			(before, id) => before.then(() => rememberRecent(db, 'a', id)),
			Promise.resolve()
		);
		const keys = await getRecentKeys(db);
		expect(keys).toHaveLength(RECENT_KEPT);
		expect(keys[0]).toEqual(['a', String(RECENT_KEPT + 4)]);
	});

	it('writes nothing where the one opened is at the head already', async () => {
		await rememberRecent(db, 'a', '1');
		const put = vi.spyOn(db.prefs, 'put');
		await rememberRecent(db, 'a', '1');
		expect(put).not.toHaveBeenCalled();
		put.mockRestore();
	});

	it('reads a list it cannot use as none', async () => {
		await db.prefs.put({ key: 'recentDrawings', value: '{"not":"a list"}' });
		expect(await getRecentKeys(db)).toEqual([]);
		await db.prefs.put({ key: 'recentDrawings', value: 'not json' });
		expect(await getRecentKeys(db)).toEqual([]);
		await rememberRecent(db, 'a', '1');
		expect(await getRecentKeys(db)).toEqual([['a', '1']]);
	});

	it('lists those still here, less the one on screen, without their text', async () => {
		const kept = await createDrawing(db, { title: 'Kept' });
		const deleted = await createDrawing(db, { title: 'Deleted' });
		const showing = await createDrawing(db, { title: 'Showing' });
		await rememberRecent(db, LOCAL_CONNECTION_ID, kept.id);
		await rememberRecent(db, LOCAL_CONNECTION_ID, deleted.id);
		await rememberRecent(db, 'gone-source', kept.id);
		await rememberRecent(db, LOCAL_CONNECTION_ID, showing.id);
		await deleteDrawing(db, deleted.id);
		const listed = await listRecentDrawings(db, drawingRef(showing));
		expect(listed.map((drawing) => drawing.title)).toEqual(['Kept']);
		expect(listed[0]).not.toHaveProperty('text');
	});

	it('lists at most as many as the field shows', async () => {
		const made = await Array.from(
			{ length: RECENT_SHOWN + 3 },
			(_, n) => `D${String(n)}`
		).reduce(async (before, title) => {
			// One after another, so the order they are opened in is the order made.
			const earlier = await before;
			const drawing = await createDrawing(db, { title });
			await rememberRecent(db, LOCAL_CONNECTION_ID, drawing.id);
			return [...earlier, drawing.title];
		}, Promise.resolve<string[]>([]));
		const listed = await listRecentDrawings(db);
		expect(listed.map((drawing) => drawing.title)).toEqual(
			[...made].reverse().slice(0, RECENT_SHOWN)
		);
	});

	it('is read for the field only while it is open', async () => {
		const drawing = await createDrawing(db, { title: 'Recent' });
		await rememberRecent(db, LOCAL_CONNECTION_ID, drawing.id);
		const { result, rerender } = renderHook(({ open }) => useRecentDrawings(open, undefined), {
			initialProps: { open: false },
		});
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(result.current).toBeUndefined();
		rerender({ open: true });
		await waitFor(() => {
			expect(result.current?.map((each) => each.title)).toEqual(['Recent']);
		});
	});

	it('is told of a drawing once, as its row first comes, and not again as the row changes', async () => {
		const first = await createDrawing(db, { title: 'First' });
		const second = await createDrawing(db, { title: 'Second' });
		const { result } = renderHook(() =>
			useOpenDrawing(first.id, { replaced: () => undefined })
		);
		await waitFor(async () => {
			expect(await getRecentKeys(db)).toEqual([[LOCAL_CONNECTION_ID, first.id]]);
		});
		await rememberRecent(db, LOCAL_CONNECTION_ID, second.id);
		const changed = first.text.replace('</svg>', '<g id="layer-9"/></svg>');
		await saveDrawing(db, first.id, changed);
		await waitFor(() => {
			expect(result.current.row?.text).toBe(changed);
		});
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(await getRecentKeys(db)).toEqual([
			[LOCAL_CONNECTION_ID, second.id],
			[LOCAL_CONNECTION_ID, first.id],
		]);
	});

	it('is told of a drawing as the editor opens it', async () => {
		const first = await createDrawing(db, { title: 'First' });
		const second = await createDrawing(db, { title: 'Second' });
		const { rerender } = renderHook(
			({ id }) => useOpenDrawing(id, { replaced: () => undefined }),
			{
				initialProps: { id: first.id },
			}
		);
		await waitFor(async () => {
			expect(await getRecentKeys(db)).toEqual([[LOCAL_CONNECTION_ID, first.id]]);
		});
		rerender({ id: second.id });
		await waitFor(async () => {
			expect(await getRecentKeys(db)).toEqual([
				[LOCAL_CONNECTION_ID, second.id],
				[LOCAL_CONNECTION_ID, first.id],
			]);
		});
	});
});

const DROPBOX = { connectionId: 'dropbox-1', provider: 'dropbox' } as const;

describe('the drawings opened lately, as sources come and go', () => {
	it('carries a source’s keys to where its drawings went, under the ids they have there', async () => {
		const fresh = freshDatabase();
		await rememberRecent(fresh, 'a', '1');
		await rememberRecent(fresh, 'b', '1');
		await rememberRecent(fresh, 'a', '2');
		await carryRecent(fresh, {
			from: 'a',
			target: 'c',
			moved: new Map([['1', '9']]),
			kept: false,
		});
		expect(await getRecentKeys(fresh)).toEqual([
			['a', '2'],
			['b', '1'],
			['c', '9'],
		]);
		await carryRecent(fresh, {
			from: 'a',
			target: 'c',
			moved: new Map([['2', '9']]),
			kept: true,
		});
		// Held under both while the rows are in both; named twice, the newer place kept.
		expect(await getRecentKeys(fresh)).toEqual([
			['a', '2'],
			['c', '9'],
			['b', '1'],
		]);
		await forgetRecentOf(fresh, 'a');
		expect(await getRecentKeys(fresh)).toEqual([
			['c', '9'],
			['b', '1'],
		]);
	});

	it('follows the device’s own drawings into the first account connected', async () => {
		const fresh = freshDatabase();
		const one = await createDrawing(fresh, { title: 'One' });
		const two = await createDrawing(fresh, { title: 'Two' });
		await rememberRecent(fresh, LOCAL_CONNECTION_ID, one.id);
		await rememberRecent(fresh, LOCAL_CONNECTION_ID, two.id);
		await bindConnection(fresh, DROPBOX);
		await finishImport(fresh, DROPBOX.connectionId);
		expect(await getRecentKeys(fresh)).toEqual([
			[DROPBOX.connectionId, two.id],
			[DROPBOX.connectionId, one.id],
		]);
		expect((await listRecentDrawings(fresh)).map((drawing) => drawing.title)).toEqual([
			'Two',
			'One',
		]);
	});

	it('goes back to the device’s own drawings when the first import is canceled', async () => {
		const fresh = freshDatabase();
		const one = await createDrawing(fresh, { title: 'One' });
		await rememberRecent(fresh, LOCAL_CONNECTION_ID, one.id);
		await bindConnection(fresh, DROPBOX);
		expect(await abandonImport(fresh, DROPBOX.connectionId)).toBe('abandoned');
		expect(await getRecentKeys(fresh)).toEqual([[LOCAL_CONNECTION_ID, one.id]]);
		expect((await listRecentDrawings(fresh)).map((drawing) => drawing.title)).toEqual(['One']);
	});

	it('follows a drawing given a new id as it moves, beside one of its id already there', async () => {
		const fresh = freshDatabase();
		await bindConnection(fresh, { ...DROPBOX, accountId: 'dbid:1' });
		await finishImport(fresh, DROPBOX.connectionId);
		const hers = await createDrawing(fresh, { title: 'Hers', text: svgOf('hers\n') });
		await fresh.drawings.update([DROPBOX.connectionId, hers.id], {
			remoteId: 'ada:1',
			dirty: 0,
		});
		await fresh.opQueue.clear();
		await fresh.drawings.add({
			...hers,
			connectionId: LOCAL_CONNECTION_ID,
			path: 'mine.svg',
			title: 'Mine',
			text: svgOf('mine\n'),
		});
		await rememberRecent(fresh, LOCAL_CONNECTION_ID, hers.id);
		await bindConnection(fresh, { ...DROPBOX, accountId: 'dbid:1' });
		const mine = (await fresh.drawings.toArray()).find((row) => row.path === 'mine.svg');
		expect(mine?.id).not.toBe(hers.id);
		expect(await getRecentKeys(fresh)).toEqual([[DROPBOX.connectionId, mine?.id]]);
		expect((await listRecentDrawings(fresh)).map((drawing) => drawing.path)).toEqual([
			'mine.svg',
		]);
	});

	it('forgets a source’s drawings with the source, and keeps another’s', async () => {
		const fresh = freshDatabase();
		await bindConnection(fresh, DROPBOX);
		await finishImport(fresh, DROPBOX.connectionId);
		const sent = await createDrawing(fresh, { title: 'Sent' });
		await fresh.drawings.update([DROPBOX.connectionId, sent.id], { remoteId: 'r:1', dirty: 0 });
		await fresh.opQueue.clear();
		await rememberRecent(fresh, 'another', 'x');
		await rememberRecent(fresh, DROPBOX.connectionId, sent.id);
		expect(await detachConnection(fresh, { connectionId: DROPBOX.connectionId })).toBe(true);
		expect(await fresh.syncState.get(DROPBOX.connectionId)).toBeUndefined();
		expect(await getRecentKeys(fresh)).toEqual([['another', 'x']]);
	});
});
