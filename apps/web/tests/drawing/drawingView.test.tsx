import { DRAWING_NAMESPACE, SVG_NAMESPACE } from '@skysa/draw-core';
import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DrawingView } from '../../src/components/drawing/DrawingView.js';

const SVG = `<svg xmlns="${SVG_NAMESPACE}" xmlns:draw="${DRAWING_NAMESPACE}" viewBox="0 0 10 10"><rect width="5" height="5"/></svg>`;

/** Object URLs made, with the blob each was made of, and revoked. */
const stubUrls = () => {
	const made: { url: string; blob: Blob }[] = [];
	const revoked: string[] = [];
	vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
		const url = `blob:view/${String(made.length + 1)}`;
		made.push({ url, blob: blob as Blob });
		return url;
	});
	vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
		revoked.push(url);
	});
	return { made, revoked };
};

describe('the drawing as an image', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('is shown through a blob: URL of its text, revoked as the text changes and as it goes', async () => {
		const { made, revoked } = stubUrls();
		const { container, rerender, unmount } = render(<DrawingView text={SVG} title="Plan" />);
		const img = container.querySelector('img');
		expect(img?.getAttribute('src')).toBe('blob:view/1');
		expect(await made[0]?.blob.text()).toBe(SVG);
		expect(revoked).toEqual([]);

		const changed = SVG.replace('width="5"', 'width="6"');
		rerender(<DrawingView text={changed} title="Plan" />);
		expect(container.querySelector('img')?.getAttribute('src')).toBe('blob:view/2');
		expect(await made[1]?.blob.text()).toBe(changed);
		expect(revoked).toEqual(['blob:view/1']);

		// The title alone changed: the same URL.
		rerender(<DrawingView text={changed} title="Plans" />);
		expect(made).toHaveLength(2);

		unmount();
		expect(revoked).toEqual(['blob:view/1', 'blob:view/2']);
	});
});
