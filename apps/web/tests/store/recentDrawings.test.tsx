import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useOpenDrawing } from '../../src/drawing/useOpenDrawing.js';
import { db, drawingRef, LOCAL_CONNECTION_ID } from '../../src/store/db.js';
import { createDrawing, deleteDrawing } from '../../src/store/drawings.js';
import { useRecentDrawings } from '../../src/store/hooks.js';
import {
	getRecentKeys,
	listRecentDrawings,
	RECENT_KEPT,
	RECENT_SHOWN,
	rememberRecent,
} from '../../src/store/recentDrawings.js';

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

	it('is told of a drawing as the editor opens it', async () => {
		const first = await createDrawing(db, { title: 'First' });
		const second = await createDrawing(db, { title: 'Second' });
		const { rerender } = renderHook(({ id }) => useOpenDrawing(id), {
			initialProps: { id: first.id },
		});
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
