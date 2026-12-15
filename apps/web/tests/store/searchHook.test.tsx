import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { db } from '../../src/store/db.js';
import { createDrawing, renameDrawing } from '../../src/store/drawings.js';
import { useDrawingSearch } from '../../src/store/hooks.js';
import type * as Search from '../../src/store/search.js';

/**
 * The index behind a search (`useDrawingSearch`, docs/ARCHITECTURE.md §7,
 * "Search"): made as the field takes the cursor, from every drawing in every
 * source, following them while it is open, and let go when the field has
 * neither the cursor nor a query.
 */

const made = vi.hoisted(() => ({ indexes: 0, stops: 0 }));

vi.mock('../../src/store/search.js', async (importOriginal) => {
	const actual = await importOriginal<typeof Search>();
	return {
		...actual,
		createDrawingSearch: (): Search.DrawingSearch => {
			made.indexes += 1;
			const search = actual.createDrawingSearch();
			return {
				...search,
				stop: () => {
					made.stops += 1;
					search.stop();
				},
			};
		},
	};
});

const titles = (hits: readonly Search.DrawingHit[] | undefined) =>
	hits?.map((hit) => hit.drawing.title);

const searching = (initialProps: { query: string; focused: boolean }) =>
	renderHook(({ query, focused }) => useDrawingSearch(query, focused), { initialProps });

describe('the index behind a search', () => {
	it('is not made while the field has neither the cursor nor a query', async () => {
		made.indexes = 0;
		const { result } = searching({ query: '', focused: false });
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 20));
		});
		expect(made.indexes).toBe(0);
		expect(result.current).toEqual([]);
	});

	it('is made as the field takes the cursor, and answers from every source', async () => {
		made.indexes = 0;
		const here = await createDrawing(db, { title: 'Harbour here', folderPath: 'trips' });
		// Another source's drawing, of the same id: two sources can each hold one.
		await db.drawings.put({
			...here,
			connectionId: 'c1',
			path: 'there.svg',
			title: 'Harbour there',
		});
		const { result, rerender } = searching({ query: '', focused: true });
		await waitFor(() => {
			expect(made.indexes).toBe(1);
		});
		rerender({ query: 'harbour', focused: true });
		await waitFor(() => {
			expect(titles(result.current)?.sort()).toEqual(['Harbour here', 'Harbour there']);
		});
		rerender({ query: 'trips', focused: true });
		await waitFor(() => {
			expect(titles(result.current)).toEqual(['Harbour here']);
		});
	});

	it('follows a drawing renamed while it is open', async () => {
		const drawing = await createDrawing(db, { title: 'Before' });
		const { result, rerender } = searching({ query: 'before', focused: true });
		await waitFor(() => {
			expect(titles(result.current)).toEqual(['Before']);
		});
		await renameDrawing(db, drawing.id, 'After');
		rerender({ query: 'after', focused: true });
		await waitFor(() => {
			expect(titles(result.current)).toEqual(['After']);
		});
	});

	it('is let go once the field has neither the cursor nor a query', async () => {
		made.stops = 0;
		made.indexes = 0;
		await createDrawing(db, { title: 'Anything' });
		const { result, rerender } = searching({ query: 'any', focused: true });
		await waitFor(() => {
			expect(titles(result.current)).toEqual(['Anything']);
		});
		rerender({ query: '', focused: false });
		await waitFor(() => {
			expect(made.stops).toBe(1);
		});
		expect(result.current).toEqual([]);
		rerender({ query: '', focused: true });
		await waitFor(() => {
			expect(made.indexes).toBe(2);
		});
	});
});
