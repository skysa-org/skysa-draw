import { DRAWING_NAMESPACE, SVG_NAMESPACE } from '@skysa/draw-core';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Thumbnail } from '../../src/components/list/Thumbnail.js';
import {
	askText,
	createThumbnailTexts,
	THUMBNAIL_MOST,
	THUMBNAIL_PICTURE_LEAST,
	THUMBNAIL_TEXT_MOST,
} from '../../src/components/list/thumbnailTexts.js';
import {
	createObjectUrlCache,
	type ObjectUrlFactory,
} from '../../src/components/list/thumbnailUrls.js';
import type * as PreviewPictures from '../../src/drawing/panels/previewPictures.js';
import type { Shrink } from '../../src/drawing/panels/previewPictures.js';
import { routeTree } from '../../src/routeTree.gen';
import { DatabaseProvider } from '../../src/store/database.js';
import { type DrawDatabase, drawingKey } from '../../src/store/db.js';
import { createDrawing, saveDrawing } from '../../src/store/drawings.js';
import { freshDatabase } from '../support/db.js';

/**
 * The text the list's pictures are drawn from (`thumbnailTexts.ts`,
 * docs/decisions/0010-the-address-and-thumbnails.md): each large picture in
 * the drawing's own bytes swapped for a small stand-in, a drawing without one
 * drawn as it is, what is made kept by the text's hash on the page and in the
 * database, a picture that will not shrink standing for itself, and never a
 * write to the drawing. jsdom cannot decode a picture, so the shrink is a
 * fake that says what it was asked.
 */

/** The list's own shrink, where a test sets one; the browser's, which jsdom has not, where not. */
const held = vi.hoisted(() => ({ shrink: undefined as Shrink | undefined }));

vi.mock('../../src/drawing/panels/previewPictures.js', async (importOriginal) => {
	const actual = await importOriginal<typeof PreviewPictures>();
	return {
		...actual,
		canShrink: () => held.shrink !== undefined,
		browserShrink: (href: string, most: number) =>
			(held.shrink ?? actual.browserShrink)(href, most),
	};
});

const PHOTO = `data:image/png;base64,${'A'.repeat(THUMBNAIL_PICTURE_LEAST)}`;
const OTHER = `data:image/jpeg;base64,${'B'.repeat(THUMBNAIL_PICTURE_LEAST)}`;
const ICON = 'data:image/png;base64,iVBORw0KGgo=';
const VECTOR = `data:image/svg+xml;base64,${'C'.repeat(THUMBNAIL_PICTURE_LEAST)}`;

const image = (href: string) => `<image x="0" y="0" width="10" height="10" href="${href}"/>`;
const svg = (inner: string) =>
	`<svg xmlns="${SVG_NAMESPACE}" xmlns:draw="${DRAWING_NAMESPACE}" viewBox="0 0 10 10">${inner}</svg>`;

/** The stand-in the fake makes of `href`. */
const small = (href: string) => `data:image/png;base64,small-${href.slice(11, 15)}`;

/** A shrink that says what it was asked, and makes a small stand-in, or fails, as told. */
const fakeShrink = (fails: ReadonlySet<string> = new Set()) => {
	const asked: { href: string; most: number }[] = [];
	const shrink: Shrink = (href, most) => {
		asked.push({ href, most });
		return fails.has(href)
			? Promise.reject(new Error('undecodable'))
			: Promise.resolve(small(href));
	};
	return { asked, shrink };
};

/** Object URLs made, with the blob each was made of. */
const factory = () => {
	const made: { url: string; blob: Blob }[] = [];
	const urls: ObjectUrlFactory = {
		create: (blob) => {
			const url = `blob:thumb/${String(made.length + 1)}`;
			made.push({ url, blob });
			return url;
		},
		revoke: () => undefined,
	};
	return { made, urls };
};

afterEach(() => {
	held.shrink = undefined;
});

/** Drawings on the device with these hashes, as a text is stored only while one has its hash. */
const drawn = (db: DrawDatabase, ...hashes: string[]) =>
	db.drawings.bulkPut(
		hashes.map((hash) => ({
			id: hash,
			connectionId: 'local',
			path: `${hash}.svg`,
			title: hash,
			text: '',
			contentHash: hash,
			dirty: 0 as const,
			deletedLocally: 0 as const,
			createdAt: 0,
			updatedAt: 0,
		}))
	);

describe('a thumbnail’s text', () => {
	it('has each large raster picture swapped for its stand-in, and the rest as they were', async () => {
		const db = freshDatabase();
		const { asked, shrink } = fakeShrink();
		const texts = createThumbnailTexts({ store: db, shrink });
		const text = svg(
			[image(PHOTO), image(ICON), image(VECTOR), image(PHOTO), image(OTHER)].join('')
		);

		const made = await texts.textOf(text, 'h1');
		expect(made).toBe(
			svg(
				[
					image(small(PHOTO)),
					image(ICON),
					image(VECTOR),
					image(small(PHOTO)),
					image(small(OTHER)),
				].join('')
			)
		);
		// One stand-in for a picture drawn twice, at the thumbnail's size.
		expect(asked).toEqual([
			{ href: PHOTO, most: THUMBNAIL_MOST },
			{ href: OTHER, most: THUMBNAIL_MOST },
		]);
	});

	it('is the drawing’s own text, at once, where it has no large picture, with nothing made or kept', async () => {
		const db = freshDatabase();
		const { asked, shrink } = fakeShrink();
		const texts = createThumbnailTexts({ store: db, shrink });
		const text = svg(`${image(ICON)}<rect width="5" height="5"/>`);

		expect(texts.textOf(text, 'h1')).toBe(text);
		expect(asked).toEqual([]);
		expect(await db.thumbnails.count()).toBe(0);
	});

	it('is the drawing’s own text where nothing can shrink a picture', () => {
		const db = freshDatabase();
		const texts = createThumbnailTexts({ store: db, shrink: undefined });
		const text = svg(image(PHOTO));
		expect(texts.textOf(text, 'h1')).toBe(text);
	});

	it('is the drawing’s own text where a picture will not shrink, kept on the page as a mark and not past it', async () => {
		const db = freshDatabase();
		await drawn(db, 'h1');
		const { asked, shrink } = fakeShrink(new Set([PHOTO]));
		const texts = createThumbnailTexts({ store: db, shrink });
		const text = svg(image(PHOTO) + image(OTHER));

		expect(await texts.textOf(text, 'h1')).toBe(text);
		// Asked again on the page: the row's own text, at once, and nothing tried again.
		expect(texts.textOf(text, 'h1')).toBe(text);
		expect(asked).toHaveLength(2);
		expect(texts.hashes()).toEqual(['h1']);
		// Not in the database: a reload tries again.
		expect(await db.thumbnails.count()).toBe(0);
	});

	it('is the drawing’s own text, with nothing made, where it is too long without its pictures', async () => {
		const db = freshDatabase();
		await drawn(db, 'h1');
		const { asked, shrink } = fakeShrink();
		const texts = createThumbnailTexts({ store: db, shrink });
		const paths = '<path d="M0 0L1 1"/>'.repeat(THUMBNAIL_TEXT_MOST / 10);
		const text = svg(image(PHOTO) + paths);

		expect(texts.textOf(text, 'h1')).toBe(text);
		expect(asked).toEqual([]);
		expect(texts.hashes()).toEqual([]);
		expect(await db.thumbnails.count()).toBe(0);
	});

	it('is the drawing’s own text, kept nowhere, where its stand-ins leave it too long', async () => {
		const db = freshDatabase();
		await drawn(db, 'h1');
		const asked: string[] = [];
		const texts = createThumbnailTexts({
			store: db,
			shrink: (href) => {
				asked.push(href);
				return Promise.resolve(`data:image/png;base64,${'Z'.repeat(THUMBNAIL_TEXT_MOST)}`);
			},
		});
		const text = svg(image(PHOTO));

		expect(await texts.textOf(text, 'h1')).toBe(text);
		expect(texts.textOf(text, 'h1')).toBe(text);
		expect(asked).toHaveLength(1);
		expect(await db.thumbnails.count()).toBe(0);
	});

	it('is not stored for a hash no drawing on the device has', async () => {
		const db = freshDatabase();
		const { shrink } = fakeShrink();
		const texts = createThumbnailTexts({ store: db, shrink });

		expect(await texts.textOf(svg(image(PHOTO)), 'h-none')).toBe(svg(image(small(PHOTO))));
		expect(await db.thumbnails.count()).toBe(0);
	});

	it('is kept in the database by the text’s hash, and the oldest let go past the bound', async () => {
		const db = freshDatabase();
		await drawn(db, 'h1', 'h2', 'h3');
		const { shrink } = fakeShrink();
		const clock = { now: 0 };
		const texts = createThumbnailTexts({
			store: db,
			shrink,
			kept: 2,
			now: () => (clock.now += 1),
		});

		await texts.textOf(svg(image(PHOTO)), 'h1');
		await texts.textOf(svg(image(OTHER)), 'h2');
		await texts.textOf(svg(image(PHOTO) + image(OTHER)), 'h3');

		expect((await db.thumbnails.toArray()).map((row) => row.hash).sort()).toEqual(['h2', 'h3']);
		expect((await db.thumbnails.get('h2'))?.text).toBe(svg(image(small(OTHER))));
	});

	it('makes two stand-ins at a time, however many drawings ask at once', async () => {
		const db = freshDatabase();
		const waiting: (() => void)[] = [];
		const running = { now: 0, most: 0 };
		const shrink: Shrink = (href) =>
			new Promise<string>((resolve) => {
				running.now += 1;
				running.most = Math.max(running.most, running.now);
				waiting.push(() => {
					running.now -= 1;
					resolve(small(href));
				});
			});
		const texts = createThumbnailTexts({ store: db, shrink });
		const many = Array.from({ length: 6 }, (_, index) =>
			texts.textOf(svg(image(`${PHOTO}${String(index)}`)), `h${String(index)}`)
		);
		const all = { done: false };
		void Promise.all(many.map((one) => Promise.resolve(one))).then(() => {
			all.done = true;
		});

		await vi.waitFor(() => {
			expect(waiting).toHaveLength(2);
		});
		// Let each go as it comes, until every one is made.
		await vi.waitFor(() => {
			waiting.splice(0).forEach((done) => {
				done();
			});
			expect(all.done).toBe(true);
		});
		expect(running.most).toBe(2);
	});
});

describe('a row’s ask for its thumbnail’s text', () => {
	it('tells its subscriber once the text is made, and the made text is what it reads', async () => {
		const db = freshDatabase();
		const { shrink } = fakeShrink();
		const texts = createThumbnailTexts({ store: db, shrink });
		const asked = askText(texts, 'h1', { current: svg(image(PHOTO)) });
		const told = vi.fn();

		expect(asked.peek()).toBeUndefined();
		asked.subscribe(told);
		expect(asked.peek()).toBeUndefined();
		await vi.waitFor(() => {
			expect(told).toHaveBeenCalledTimes(1);
		});
		expect(asked.peek()).toBe(svg(image(small(PHOTO))));
	});

	it('is the text itself, told at once, where there is nothing to make', () => {
		const db = freshDatabase();
		const { shrink } = fakeShrink();
		const texts = createThumbnailTexts({ store: db, shrink });
		const text = svg('<rect width="5" height="5"/>');
		const asked = askText(texts, 'h1', { current: text });
		const told = vi.fn();

		asked.subscribe(told);
		expect(told).toHaveBeenCalledTimes(1);
		expect(asked.peek()).toBe(text);
	});

	it('tells nothing, and keeps nothing, of an answer that comes after it let go', async () => {
		const db = freshDatabase();
		const { shrink } = fakeShrink();
		const texts = createThumbnailTexts({ store: db, shrink });
		const text = svg(image(PHOTO));
		const stale = askText(texts, 'h1', { current: text });
		const told = vi.fn();

		const unsubscribe = stale.subscribe(told);
		unsubscribe();
		await texts.textOf(text, 'h1');
		await Promise.resolve();
		expect(told).not.toHaveBeenCalled();
		expect(stale.peek()).toBeUndefined();
	});
});

// jsdom has no `IntersectionObserver`: each row is seen at once, as an old browser's would be.
describe('a thumbnail of a drawing with a photo in it', () => {
	it('is drawn from the smaller text, made once on the page and once across a reload', async () => {
		const db = freshDatabase();
		await drawn(db, 'h1');
		const { asked, shrink } = fakeShrink();
		const text = svg(image(PHOTO));
		const { made, urls } = factory();
		const cache = createObjectUrlCache(urls, 0);
		const texts = createThumbnailTexts({ store: db, shrink });

		const first = render(<Thumbnail text={text} hash="h1" urls={cache} texts={texts} />);
		await waitFor(() => {
			expect(first.container.querySelector('img')?.getAttribute('src')).toBe('blob:thumb/1');
		});
		expect(await made[0]?.blob.text()).toBe(svg(image(small(PHOTO))));
		expect(asked).toHaveLength(1);

		// A second row of it, and the first drawn again: nothing made.
		const second = render(<Thumbnail text={text} hash="h1" urls={cache} texts={texts} />);
		first.unmount();
		await waitFor(() => {
			expect(second.container.querySelector('img')).not.toBeNull();
		});
		second.unmount();
		const again = render(<Thumbnail text={text} hash="h1" urls={cache} texts={texts} />);
		await waitFor(() => {
			expect(again.container.querySelector('img')).not.toBeNull();
		});
		expect(asked).toHaveLength(1);
		again.unmount();

		// A reload: a page with nothing made, over the same database.
		const reloaded = createThumbnailTexts({ store: db, shrink });
		const after = render(<Thumbnail text={text} hash="h1" urls={cache} texts={reloaded} />);
		await waitFor(() => {
			expect(after.container.querySelector('img')).not.toBeNull();
		});
		expect(asked).toHaveLength(1);
		expect(await made.at(-1)?.blob.text()).toBe(svg(image(small(PHOTO))));
	});

	it('is drawn from the drawing’s own picture where it will not shrink', async () => {
		const db = freshDatabase();
		const { shrink } = fakeShrink(new Set([PHOTO]));
		const text = svg(image(PHOTO));
		const { made, urls } = factory();
		const texts = createThumbnailTexts({ store: db, shrink });

		const { container } = render(
			<Thumbnail text={text} hash="h1" urls={createObjectUrlCache(urls, 0)} texts={texts} />
		);
		await waitFor(() => {
			expect(container.querySelector('img')).not.toBeNull();
		});
		expect(await made[0]?.blob.text()).toBe(text);
	});

	it('is a plain box for a file that is no drawing, with nothing asked of it', () => {
		const db = freshDatabase();
		const { asked, shrink } = fakeShrink();
		const texts = createThumbnailTexts({ store: db, shrink });
		const { container } = render(
			<Thumbnail text={`<html>${image(PHOTO)}</html>`} hash="h1" texts={texts} />
		);
		const box = container.querySelector('.drawing-thumb');
		expect(box?.hasAttribute('data-unreadable')).toBe(true);
		expect(box?.querySelector('img')).toBeNull();
		expect(asked).toEqual([]);
	});

	it('is a plain box where the browser cannot draw the smaller text', async () => {
		const db = freshDatabase();
		const { shrink } = fakeShrink();
		const { urls } = factory();
		const texts = createThumbnailTexts({ store: db, shrink });
		const { container } = render(
			<Thumbnail
				text={svg(image(PHOTO))}
				hash="h1"
				urls={createObjectUrlCache(urls, 0)}
				texts={texts}
			/>
		);
		const img = await waitFor(() => {
			const found = container.querySelector('img');
			if (found === null) throw new Error('the picture is drawn');
			return found;
		});
		act(() => {
			img.dispatchEvent(new Event('error'));
		});
		expect(container.querySelector('.drawing-thumb')?.hasAttribute('data-unreadable')).toBe(
			true
		);
		expect(container.querySelector('img')).toBeNull();
	});
});

describe('the list’s thumbnail of a drawing with a photo in it', () => {
	it('is made without writing to the drawing or queueing anything', async () => {
		const db = freshDatabase();
		const { asked, shrink } = fakeShrink();
		held.shrink = shrink;
		const created = await createDrawing(db, { title: 'Photo' });
		await saveDrawing(db, created.id, created.text.replace('</svg>', `${image(PHOTO)}</svg>`));
		const before = await db.drawings.get(drawingKey(created));
		const queued = await db.opQueue.toArray();
		const router = createRouter({
			routeTree,
			history: createMemoryHistory({ initialEntries: ['/'] }),
		});
		render(
			<DatabaseProvider database={db}>
				<RouterProvider router={router} />
			</DatabaseProvider>
		);

		const row = await screen.findByRole('button', { name: /^Photo/ });
		await waitFor(() => {
			expect(row.querySelector('.drawing-thumb img')?.getAttribute('src')).toMatch(/^blob:/);
		});
		expect(asked.map((one) => one.href)).toEqual([PHOTO]);
		await waitFor(async () => {
			expect(await db.thumbnails.count()).toBe(1);
		});

		expect(await db.drawings.get(drawingKey(created))).toEqual(before);
		expect(await db.opQueue.toArray()).toEqual(queued);
	});
});
