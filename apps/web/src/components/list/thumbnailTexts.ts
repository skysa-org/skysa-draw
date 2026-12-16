import { type EmbeddedPicture, embeddedPictures, withPictureHrefs } from '@skysa/draw-core';
import { cell } from '@skysa/storage';

import { browserShrink, canShrink, type Shrink } from '../../drawing/panels/previewPictures.js';
import type { DrawDatabase } from '../../store/db.js';
import { watchThumbnailSweeps } from '../../store/thumbnails.js';

/**
 * The text a drawing's picture in the list is drawn from
 * (docs/decisions/0010-the-address-and-thumbnails.md, "Thumbnails"): its
 * stored text, with each large picture in its own bytes swapped for a stand-in
 * `THUMBNAIL_MOST` pixels on its longer side. A raster layer's picture is a
 * `data:` URL of its every pixel, megabytes of it for a photo, and drawn as it
 * is the browser would copy all of it into the thumbnail's blob and decode
 * every pixel for a picture 40 px wide. The stand-ins are made as the layers
 * panel's are (`browserShrink`, `drawing/panels/previewPictures.ts`), in the
 * pictures worker where it can, a few at a time however many rows come into
 * view at once (`SHRINKS_AT_ONCE`).
 *
 * Found in the text by core's scanner (`embeddedPictures`), never parsed, and
 * swapped in a copy (`withPictureHrefs`): the drawing's row is only read, and
 * nothing here writes to it or queues anything. A drawing with no such
 * picture, which is most of them, is drawn from its own text, at once, with
 * nothing made and nothing kept. A picture the browser cannot shrink stands
 * for itself, as it would have.
 *
 * What is made is kept by the hash of the text it was made from: on the page,
 * so a row drawn again asks for nothing, and in the database's `thumbnails`
 * table, so a reload makes nothing again, the oldest let go of past
 * `THUMBNAIL_TEXTS_KEPT`, and those no drawing has any more swept from both
 * once a source has gone (`store/thumbnails.ts`). One whose shrink failed is kept on the page only,
 * so a worker that failed once is tried again after a reload. It is derived:
 * made again from the text whenever it is not there.
 */

/** A stand-in's longer side, in pixels: the row's 40 px box at about three device pixels to one. */
export const THUMBNAIL_MOST = 128;

/**
 * The shortest `href` swapped, in characters: a picture smaller than this is
 * about the size its stand-in would be, and is drawn as it is.
 */
export const THUMBNAIL_PICTURE_LEAST = 64 * 1024;

/** How many texts the database keeps, and the page. */
const THUMBNAIL_TEXTS_KEPT = 300;

/** How many stand-ins are made at once: the rest wait their turn, in the order their rows came into view. */
const SHRINKS_AT_ONCE = 2;

export type ThumbnailTexts = Readonly<{
	/**
	 * The text the picture of `text`, whose hash is `hash`, is drawn from: at
	 * once where it is the text itself or made already, and once it is made
	 * where not. Never rejects.
	 */
	textOf: (text: string, hash: string) => string | Promise<string>;
	/** The hashes the page holds a text for, made or being made. */
	hashes: () => readonly string[];
	/** Let go of the page's texts of `hashes`; one still being made is not stored once it is. */
	forget: (hashes: readonly string[]) => void;
}>;

type Options = Readonly<{
	/** Where made texts are kept between loads. */
	store: Pick<DrawDatabase, 'thumbnails' | 'transaction'>;
	/** What makes a stand-in; none where nothing can, and every text is drawn as it is. */
	shrink: Shrink | undefined;
	kept?: number;
	now?: () => number;
}>;

/** `work` run once fewer than `most` others run, in the order asked. */
const limited = (most: number) => {
	const running = cell(0);
	const waiting = new Map<number, () => void>();
	const asked = cell(0);
	const next = (): void => {
		const [first] = waiting;
		if (first === undefined) {
			running.current -= 1;
			return;
		}
		waiting.delete(first[0]);
		first[1]();
	};
	return async <T>(work: () => Promise<T>): Promise<T> => {
		if (running.current < most) running.current += 1;
		else {
			asked.current += 1;
			const turn = asked.current;
			await new Promise<void>((resolve) => {
				waiting.set(turn, resolve);
			});
		}
		try {
			return await work();
		} finally {
			next();
		}
	};
};

type Made = Readonly<{ text: string; whole: boolean }>;

export const createThumbnailTexts = ({
	store,
	shrink,
	kept = THUMBNAIL_TEXTS_KEPT,
	now = Date.now,
}: Options): ThumbnailTexts => {
	/** What the page has made, or is making, by hash, oldest first. */
	const page = new Map<string, string | Promise<string>>();
	const inTurn = limited(SHRINKS_AT_ONCE);

	const onPage = (hash: string, text: string | Promise<string>): void => {
		page.delete(hash);
		page.set(hash, text);
		[...page.keys()].slice(0, Math.max(0, page.size - kept)).forEach((old) => {
			page.delete(old);
		});
	};

	/**
	 * The text kept, and the oldest let go past `kept`. Not where the page let
	 * go of it while it was made, as a sweep does once its drawing has gone;
	 * where the database will not, nothing: it is made again.
	 */
	const remember = async (hash: string, text: string): Promise<void> => {
		if (!page.has(hash)) return;
		await store
			.transaction('rw', store.thumbnails, async () => {
				await store.thumbnails.put({ hash, text, madeAt: now() });
				const over = (await store.thumbnails.count()) - kept;
				if (over <= 0) return;
				await store.thumbnails.bulkDelete(
					await store.thumbnails.orderBy('madeAt').limit(over).primaryKeys()
				);
			})
			.catch(() => undefined);
	};

	const make = async (
		taken: Shrink,
		text: string,
		pictures: readonly EmbeddedPicture[]
	): Promise<Made> => {
		const hrefs = [...new Set(pictures.map((picture) => picture.href))];
		const shrunk = await Promise.all(
			hrefs.map((href) =>
				inTurn(() => taken(href, THUMBNAIL_MOST)).then(
					(small) => ({ href, small, done: true }),
					() => ({ href, small: href, done: false })
				)
			)
		);
		const small = new Map(shrunk.map(({ href, small: made }) => [href, made]));
		const swaps = pictures
			.map((picture) => ({ ...picture, href: small.get(picture.href) ?? picture.href }))
			.filter((swap, index) => swap.href !== pictures[index]?.href);
		return {
			text: withPictureHrefs(text, swaps),
			whole: shrunk.every(({ done }) => done),
		};
	};

	const madeFor = async (
		taken: Shrink,
		text: string,
		hash: string,
		pictures: readonly EmbeddedPicture[]
	): Promise<string> => {
		const stored = await store.thumbnails.get(hash).catch(() => undefined);
		if (stored !== undefined) return stored.text;
		const made = await make(taken, text, pictures);
		if (made.whole) await remember(hash, made.text);
		return made.text;
	};

	return {
		textOf: (text, hash) => {
			const known = page.get(hash);
			if (known !== undefined) return known;
			if (shrink === undefined) return text;
			const pictures = embeddedPictures(text, THUMBNAIL_PICTURE_LEAST);
			if (pictures.length === 0) return text;
			const making = madeFor(shrink, text, hash, pictures).catch(() => text);
			onPage(hash, making);
			void making.then((made) => {
				// Still the page's, and not let go of meanwhile.
				if (page.get(hash) === making) page.set(hash, made);
			});
			return making;
		},
		hashes: () => [...page.keys()],
		forget: (hashes) => {
			hashes.forEach((hash) => {
				page.delete(hash);
			});
		},
	};
};

/** One for each database, as a test hands in its own. */
const forDatabase = new WeakMap<DrawDatabase, ThumbnailTexts>();

/** The thumbnail texts of `db`, made with the browser's shrink, where it has one. */
export const thumbnailTextsOf = (db: DrawDatabase): ThumbnailTexts => {
	const known = forDatabase.get(db);
	if (known !== undefined) return known;
	const made = createThumbnailTexts({
		store: db,
		shrink: canShrink() ? browserShrink : undefined,
	});
	forDatabase.set(db, made);
	// For the page's life, as `made` is: nothing lets go of a database's texts but the page going.
	watchThumbnailSweeps(db, made);
	return made;
};
