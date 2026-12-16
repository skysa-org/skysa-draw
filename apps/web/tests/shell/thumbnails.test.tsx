import { DRAWING_NAMESPACE, SVG_NAMESPACE } from '@skysa/draw-core';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Thumbnail } from '../../src/components/list/Thumbnail.js';
import {
	createObjectUrlCache,
	type ObjectUrlFactory,
} from '../../src/components/list/thumbnailUrls.js';
import { routeTree } from '../../src/routeTree.gen';
import { DatabaseProvider } from '../../src/store/database.js';
import { drawingKey } from '../../src/store/db.js';
import { createDrawing } from '../../src/store/drawings.js';
import { freshDatabase } from '../support/db.js';

/**
 * The drawing list's pictures (docs/decisions/0010-the-address-and-thumbnails.md):
 * each drawing's stored text through an `<img>` of a `blob:` URL, made only
 * once its row comes near the screen, kept by the text's hash, revoked once
 * nothing shows it, a plain box for a file that is no drawing, and never a
 * write to the drawing. jsdom has neither blob URLs nor an
 * `IntersectionObserver`, so both are stood in for here.
 */

const SVG = `<svg xmlns="${SVG_NAMESPACE}" xmlns:draw="${DRAWING_NAMESPACE}" viewBox="0 0 10 10"><rect width="5" height="5"/></svg>`;

/** Object URLs made and revoked, with the blob each was made of. */
const factory = () => {
	const made: { url: string; blob: Blob }[] = [];
	const revoked: string[] = [];
	const urls: ObjectUrlFactory = {
		create: (blob) => {
			const url = `blob:thumb/${String(made.length + 1)}`;
			made.push({ url, blob });
			return url;
		},
		revoke: (url) => {
			revoked.push(url);
		},
	};
	return { made, revoked, urls };
};

/** An `IntersectionObserver` that sees only what a test says has come into view. */
const observers: IntersectionObserverCallback[] = [];
const comeIntoView = (element: Element) => {
	act(() => {
		observers.forEach((callback) => {
			callback(
				[{ isIntersecting: true, target: element } as IntersectionObserverEntry],
				{} as IntersectionObserver
			);
		});
	});
};

class FakeObserver {
	constructor(callback: IntersectionObserverCallback) {
		observers.push(callback);
	}
	observe = () => undefined;
	disconnect = () => undefined;
}

describe('the object URLs', () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it('makes one URL per text however many hold it, and revokes it after the grace once none does', () => {
		const { made, revoked, urls } = factory();
		const cache = createObjectUrlCache(urls, 1000);
		const blob = vi.fn(() => new Blob([SVG], { type: 'image/svg+xml' }));

		const first = cache.acquire('h1', blob);
		const second = cache.acquire('h1', blob);
		expect(first.url).toBe(second.url);
		expect(made).toHaveLength(1);
		expect(blob).toHaveBeenCalledTimes(1);

		first.release();
		first.release();
		second.release();
		vi.advanceTimersByTime(999);
		expect(revoked).toEqual([]);
		// Asked for again inside the grace: the same URL, nothing made.
		const again = cache.acquire('h1', blob);
		expect(again.url).toBe(first.url);
		again.release();
		vi.advanceTimersByTime(1000);
		expect(revoked).toEqual([first.url]);

		// Asked for after: made again.
		expect(cache.acquire('h1', blob).url).not.toBe(first.url);
		expect(made).toHaveLength(2);
	});
});

describe('the object URLs, on a timer handed in', () => {
	it('revokes a URL nothing holds when its timer runs, and not once it is held again', () => {
		const { revoked, urls } = factory();
		const timers: { run: () => void; ms: number; cancelled: boolean }[] = [];
		const timer = (run: () => void, ms: number) => {
			const set = { run, ms, cancelled: false };
			timers.push(set);
			return () => {
				set.cancelled = true;
			};
		};
		const cache = createObjectUrlCache(urls, 500, timer);
		const blob = () => new Blob([SVG], { type: 'image/svg+xml' });

		const first = cache.acquire('h1', blob);
		first.release();
		expect(timers.map(({ ms }) => ms)).toEqual([500]);
		const again = cache.acquire('h1', blob);
		expect(timers[0]?.cancelled).toBe(true);
		again.release();
		expect(timers).toHaveLength(2);
		timers[1]?.run();
		expect(revoked).toEqual([first.url]);
	});
});

describe('a thumbnail', () => {
	beforeEach(() => {
		vi.stubGlobal('IntersectionObserver', FakeObserver);
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		observers.length = 0;
	});

	it('is made from the text through a blob: URL once in view, and revoked once gone', async () => {
		const { made, revoked, urls } = factory();
		const cache = createObjectUrlCache(urls, 0);
		const { container, unmount } = render(<Thumbnail text={SVG} hash="h1" urls={cache} />);
		const box = container.querySelector('.drawing-thumb');
		if (box === null) throw new Error('the box is drawn');

		// Not yet in view: nothing made.
		expect(made).toHaveLength(0);
		expect(box.querySelector('img')).toBeNull();

		comeIntoView(box);
		const img = box.querySelector('img');
		expect(img?.getAttribute('src')).toBe('blob:thumb/1');
		expect(img?.getAttribute('alt')).toBe('');
		expect(made[0]?.blob.type).toBe('image/svg+xml');
		expect(await made[0]?.blob.text()).toBe(SVG);
		// Not a node of the drawing's in the page: only the picture of it.
		expect(box.querySelector('svg, rect')).toBeNull();

		unmount();
		await waitFor(() => {
			expect(revoked).toEqual(['blob:thumb/1']);
		});
	});

	it('takes a new URL for a changed text, and lets the old one go', async () => {
		const { made, revoked, urls } = factory();
		const cache = createObjectUrlCache(urls, 0);
		const { container, rerender } = render(<Thumbnail text={SVG} hash="h1" urls={cache} />);
		const box = container.querySelector('.drawing-thumb');
		if (box === null) throw new Error('the box is drawn');
		comeIntoView(box);

		const changed = SVG.replace('width="5"', 'width="6"');
		rerender(<Thumbnail text={changed} hash="h2" urls={cache} />);
		expect(box.querySelector('img')?.getAttribute('src')).toBe('blob:thumb/2');
		expect(await made[1]?.blob.text()).toBe(changed);
		await waitFor(() => {
			expect(revoked).toEqual(['blob:thumb/1']);
		});
	});

	it('holds the new key’s URL as its hash changes, and lets the old one go after the grace', () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const { made, revoked, urls } = factory();
		const cache = createObjectUrlCache(urls, 1000);
		const { container, rerender, unmount } = render(
			<Thumbnail text={SVG} hash="h1" urls={cache} />
		);
		const box = container.querySelector('.drawing-thumb');
		if (box === null) throw new Error('the box is drawn');
		comeIntoView(box);
		expect(box.querySelector('img')?.getAttribute('src')).toBe('blob:thumb/1');

		rerender(<Thumbnail text={SVG.replace('width="5"', 'width="6"')} hash="h2" urls={cache} />);
		expect(box.querySelector('img')?.getAttribute('src')).toBe('blob:thumb/2');
		expect(made).toHaveLength(2);
		act(() => {
			vi.advanceTimersByTime(1000);
		});
		expect(revoked).toEqual(['blob:thumb/1']);

		unmount();
		act(() => {
			vi.advanceTimersByTime(1000);
		});
		expect(revoked).toEqual(['blob:thumb/1', 'blob:thumb/2']);
		vi.useRealTimers();
	});

	it('is a plain box for a file that is no drawing, with nothing made of it', () => {
		const { made, urls } = factory();
		const cache = createObjectUrlCache(urls, 0);
		const { container } = render(
			<Thumbnail text="<html><script>alert(1)</script></html>" hash="h1" urls={cache} />
		);
		const box = container.querySelector('.drawing-thumb');
		if (box === null) throw new Error('the box is drawn');
		comeIntoView(box);

		expect(box.hasAttribute('data-unreadable')).toBe(true);
		expect(box.querySelector('img')).toBeNull();
		expect(made).toHaveLength(0);
	});

	it('is a plain box for a drawing the browser cannot draw', () => {
		const { urls } = factory();
		const cache = createObjectUrlCache(urls, 0);
		const { container } = render(<Thumbnail text={SVG} hash="h1" urls={cache} />);
		const box = container.querySelector('.drawing-thumb');
		if (box === null) throw new Error('the box is drawn');
		comeIntoView(box);

		const img = box.querySelector('img');
		if (img === null) throw new Error('the picture is drawn');
		act(() => {
			img.dispatchEvent(new Event('error'));
		});
		expect(box.hasAttribute('data-unreadable')).toBe(true);
		expect(box.querySelector('img')).toBeNull();
	});
});

describe('the list’s thumbnails', () => {
	it('shows each drawing’s picture without writing to it', async () => {
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan' });
		const before = await db.drawings.get(drawingKey(made));
		const queued = await db.opQueue.count();
		const router = createRouter({
			routeTree,
			history: createMemoryHistory({ initialEntries: ['/'] }),
		});
		render(
			<DatabaseProvider database={db}>
				<RouterProvider router={router} />
			</DatabaseProvider>
		);

		const row = await screen.findByRole('button', { name: /^Plan/ });
		// No `IntersectionObserver` in jsdom: made at once, as an old browser would.
		await waitFor(() => {
			expect(row.querySelector('.drawing-thumb img')?.getAttribute('src')).toMatch(/^blob:/);
		});
		// Decorative: the row is still named by the drawing's title.
		expect(row.querySelector('.drawing-thumb')?.getAttribute('aria-hidden')).toBe('true');

		const after = await db.drawings.get(drawingKey(made));
		expect(after).toEqual(before);
		expect(after?.dirty).toBe(before?.dirty);
		expect(await db.opQueue.count()).toBe(queued);
	});
});
