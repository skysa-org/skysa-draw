import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useDrawingSearch } from '../../src/store/hooks.js';
import type * as Search from '../../src/store/search.js';

const load = vi.hoisted(() => ({ count: 0, fail: true }));

vi.mock('../../src/store/search.js', async (importOriginal) => {
	load.count += 1;
	if (load.fail) throw new Error('offline');
	return importOriginal<typeof Search>();
});

const searching = (initialProps: { query: string; focused: boolean }) =>
	renderHook(
		({ query, focused }) => {
			try {
				return useDrawingSearch(query, focused);
			} catch (error) {
				return error;
			}
		},
		{ initialProps }
	);

describe('search’s module', () => {
	it('is not fetched until the field opens, and a failed fetch is reported', async () => {
		const { result, rerender, unmount } = searching({ query: '', focused: false });
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 20));
		});
		expect(load.count).toBe(0);
		expect(result.current).toEqual([]);
		rerender({ query: '', focused: true });
		await waitFor(() => {
			expect(result.current).toBeInstanceOf(Error);
		});
		expect(load.count).toBe(1);
		unmount();
	});

	it('is fetched again by the next search to open after a failure', async () => {
		load.fail = false;
		const before = load.count;
		const { result } = searching({ query: '', focused: true });
		await waitFor(() => {
			expect(result.current).toEqual([]);
		});
		expect(load.count).toBeGreaterThan(before);
	});
});
