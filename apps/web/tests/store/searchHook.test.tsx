import { DRAWING_NAMESPACE, SVG_NAMESPACE } from '@skysa/draw-core';
import { act, renderHook, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { db } from '../../src/store/db.js';
import type * as Digest from '../../src/store/digest.js';
import { createDrawing, renameDrawing } from '../../src/store/drawings.js';
import { useDrawingSearch } from '../../src/store/hooks.js';
import type * as Search from '../../src/store/search.js';

/**
 * The index behind a search (`useDrawingSearch`, docs/ARCHITECTURE.md §7,
 * "Search"): made as the field takes the cursor, from every drawing in every
 * source, following them while it is open, and let go when the field has
 * neither the cursor nor a query.
 */

const made = vi.hoisted(() => ({
	indexes: 0,
	stops: 0,
	/** Where set, the next index made answers only once this settles, and answers `Stale`. */
	stale: undefined as Promise<void> | undefined,
}));

/** Where set, a big drawing's words are not read until it is let through. */
const gate = vi.hoisted(() => ({ held: undefined as Promise<void> | undefined }));

vi.mock('../../src/store/digest.js', async (importOriginal) => {
	const actual = await importOriginal<typeof Digest>();
	return {
		...actual,
		readWords: async (text: string) => {
			await gate.held;
			return actual.readWords(text);
		},
	};
});

vi.mock('../../src/store/search.js', async (importOriginal) => {
	const actual = await importOriginal<typeof Search>();
	return {
		...actual,
		createDrawingSearch: (): Search.DrawingSearch => {
			made.indexes += 1;
			const search = actual.createDrawingSearch();
			const stale = made.stale;
			made.stale = undefined;
			if (stale !== undefined)
				return {
					refresh: async () => {
						await stale;
						return true;
					},
					stop: () => {
						made.stops += 1;
					},
					find: () => [{ drawing: { title: 'Stale' } } as Search.DrawingHit],
				};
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

afterEach(() => {
	gate.held = undefined;
	made.stale = undefined;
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

	it('finds a drawing by its name while a big drawing’s words are still being read, and by them after', async () => {
		const release = Promise.withResolvers<void>();
		gate.held = release.promise;
		const picture = 'A'.repeat(100 * 1024);
		await createDrawing(db, {
			text: `<svg xmlns="${SVG_NAMESPACE}" xmlns:draw="${DRAWING_NAMESPACE}"><title>Holiday</title><image href="data:image/png;base64,${picture}"/><text>Beach</text></svg>`,
		});
		await createDrawing(db, { title: 'Small' });
		const { result, rerender } = searching({ query: 'holiday', focused: true });
		await waitFor(() => {
			expect(titles(result.current)).toEqual(['Holiday']);
		});
		rerender({ query: 'small', focused: true });
		await waitFor(() => {
			expect(titles(result.current)).toEqual(['Small']);
		});
		rerender({ query: 'beach', focused: true });
		expect(titles(result.current)).toEqual([]);
		release.resolve();
		await waitFor(() => {
			expect(titles(result.current)).toEqual(['Holiday']);
		});
	});

	it('drops a late answer from a search that has been replaced', async () => {
		made.indexes = 0;
		const late = Promise.withResolvers<void>();
		made.stale = late.promise;
		await createDrawing(db, { title: 'Anything' });
		const { result, rerender } = searching({ query: 'any', focused: true });
		await waitFor(() => {
			expect(made.indexes).toBe(1);
		});
		rerender({ query: '', focused: false });
		rerender({ query: 'any', focused: true });
		await waitFor(() => {
			expect(titles(result.current)).toEqual(['Anything']);
		});
		await act(async () => {
			late.resolve();
			await new Promise((resolve) => setTimeout(resolve, 20));
		});
		expect(titles(result.current)).toEqual(['Anything']);
	});

	it('is stopped once when the field goes, not when StrictMode subscribes again', async () => {
		made.stops = 0;
		await createDrawing(db, { title: 'Anything' });
		const { result, unmount } = renderHook(() => useDrawingSearch('any', true), {
			wrapper: StrictMode,
		});
		await waitFor(() => {
			expect(titles(result.current)).toEqual(['Anything']);
		});
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 20));
		});
		expect(made.stops).toBe(0);
		unmount();
		await waitFor(() => {
			expect(made.stops).toBe(1);
		});
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 20));
		});
		expect(made.stops).toBe(1);
	});
});
