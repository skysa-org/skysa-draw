import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { useDocumentTitle } from '../../src/hooks/useDocumentTitle.js';

describe('useDocumentTitle', () => {
	const original = document.title;

	afterEach(() => {
		document.title = original;
	});

	it('updates document.title and restores the previous title on unmount', () => {
		document.title = 'Draw';
		const { rerender, unmount } = renderHook(
			({ title }: { title: string | undefined }) => useDocumentTitle(title),
			{ initialProps: { title: 'Harbor — Draw' } }
		);
		expect(document.title).toBe('Harbor — Draw');

		rerender({ title: 'Cove — Draw' });
		expect(document.title).toBe('Cove — Draw');

		unmount();
		expect(document.title).toBe('Draw');
	});

	it('leaves document.title alone while undefined', () => {
		document.title = 'Draw';
		const { rerender } = renderHook(
			({ title }: { title: string | undefined }) => useDocumentTitle(title),
			{ initialProps: { title: undefined as string | undefined } }
		);
		expect(document.title).toBe('Draw');

		rerender({ title: 'Harbor — Draw' });
		expect(document.title).toBe('Harbor — Draw');
	});
});
