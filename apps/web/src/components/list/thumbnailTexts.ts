import { type EmbeddedPicture, embeddedPictures, withPictureHrefs } from '@skysa/draw-core';
import { cell } from '@skysa/storage';
import type { RefObject } from 'react';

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
 * once a source has gone (`store/thumbnails.ts`). It is stored only while a
 * drawing on the device still has that hash, checked in the transaction that
 * stores it, so a sweep that runs while a stand-in is made cannot be undone by
 * it. It is derived: made again from the text whenever it is not there.
 *
 * Kept only where it is small, `THUMBNAIL_TEXT_MOST` characters at most: a
 * drawing whose text is large without its pictures, heavy in vectors, is drawn
 * from its own text, as is one with a picture that would not shrink. For
 * those the page keeps only a mark that says so (`OWN`), never a copy, so no
 * text of megabytes is held twice; one that failed is tried again after a
 * reload, since a worker that failed once may not again.
 */

/** A stand-in's longer side, in pixels: the row's 40 px box at about three device pixels to one. */
export const THUMBNAIL_MOST = 128;

/**
 * The shortest `href` swapped, in characters: a picture smaller than this is
 * about the size its stand-in would be, and is drawn as it is.
 */
export const THUMBNAIL_PICTURE_LEAST = 64 * 1024;

/**
 * The longest text kept, in characters, on the page or in the database: some
 * ten times what a drawing of 40 px stand-ins needs, and a tenth of what a
 * photo's `data:` URL alone is.
 */
export const THUMBNAIL_TEXT_MOST = 256 * 1024;

/** The mark of a drawing drawn from its own text: its stand-ins would not shrink, or not small enough. */
const OWN = Symbol('own text');
type Own = typeof OWN;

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
	/** Let go of the page's texts of `hashes`. */
	forget: (hashes: readonly string[]) => void;
}>;

type Options = Readonly<{
	/** Where made texts are kept between loads. */
	store: Pick<DrawDatabase, 'thumbnails' | 'drawings' | 'transaction'>;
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

export const createThumbnailTexts = ({
	store,
	shrink,
	kept = THUMBNAIL_TEXTS_KEPT,
	now = Date.now,
}: Options): ThumbnailTexts => {
	/** What the page has made, or is making, by hash, oldest first. */
	const page = new Map<string, string | Promise<string> | Own>();
	const inTurn = limited(SHRINKS_AT_ONCE);

	const onPage = (hash: string, text: string | Promise<string> | Own): void => {
		page.delete(hash);
		page.set(hash, text);
		[...page.keys()].slice(0, Math.max(0, page.size - kept)).forEach((old) => {
			page.delete(old);
		});
	};

	/**
	 * The text kept, and the oldest let go past `kept`: only while a drawing on
	 * the device has `hash`, asked in the same transaction, so a sweep before it
	 * or after it leaves no text of a drawing that has gone. Where the database
	 * will not, nothing: it is made again.
	 */
	const remember = async (hash: string, text: string): Promise<void> => {
		await store
			.transaction('rw', store.thumbnails, store.drawings, async () => {
				if ((await store.drawings.where('contentHash').equals(hash).count()) === 0) return;
				await store.thumbnails.put({ hash, text, madeAt: now() });
				const over = (await store.thumbnails.count()) - kept;
				if (over <= 0) return;
				await store.thumbnails.bulkDelete(
					await store.thumbnails.orderBy('madeAt').limit(over).primaryKeys()
				);
			})
			.catch(() => undefined);
	};

	/** The text with its stand-ins; `OWN` where one would not shrink. */
	const make = async (
		taken: Shrink,
		text: string,
		pictures: readonly EmbeddedPicture[]
	): Promise<string | Own> => {
		const hrefs = [...new Set(pictures.map((picture) => picture.href))];
		const shrunk = await Promise.all(
			hrefs.map((href) =>
				inTurn(() => taken(href, THUMBNAIL_MOST)).then(
					(small) => ({ href, small, done: true }),
					() => ({ href, small: href, done: false })
				)
			)
		);
		if (!shrunk.every(({ done }) => done)) return OWN;
		const small = new Map(shrunk.map(({ href, small: made }) => [href, made]));
		const swaps = pictures
			.map((picture) => ({ ...picture, href: small.get(picture.href) ?? picture.href }))
			.filter((swap, index) => swap.href !== pictures[index]?.href);
		return withPictureHrefs(text, swaps);
	};

	const madeFor = async (
		taken: Shrink,
		text: string,
		hash: string,
		pictures: readonly EmbeddedPicture[]
	): Promise<string | Own> => {
		const stored = await store.thumbnails.get(hash).catch(() => undefined);
		if (stored !== undefined) return stored.text;
		const made = await make(taken, text, pictures);
		if (made === OWN || made.length > THUMBNAIL_TEXT_MOST) return OWN;
		await remember(hash, made);
		return made;
	};

	return {
		textOf: (text, hash) => {
			const known = page.get(hash);
			if (known === OWN) return text;
			if (known !== undefined) return known;
			if (shrink === undefined) return text;
			const pictures = embeddedPictures(text, THUMBNAIL_PICTURE_LEAST);
			// What is not a picture already too long to keep: drawn as it is, nothing made.
			const rest = text.length - pictures.reduce((sum, { from, to }) => sum + (to - from), 0);
			if (pictures.length === 0 || rest > THUMBNAIL_TEXT_MOST) return text;
			const made = madeFor(shrink, text, hash, pictures).catch((): Own => OWN);
			const making = made.then((answer) => (answer === OWN ? text : answer));
			onPage(hash, making);
			void made.then((answer) => {
				// Still the page's, and not let go of meanwhile: the text, or the mark, never the row's text again.
				if (page.get(hash) === making) page.set(hash, answer);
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

/** What a row reads its picture's text from (`useSyncExternalStore`): nothing until it is asked, once subscribed. */
export type AskedText = Readonly<{
	subscribe: (listener: () => void) => () => void;
	peek: () => string | undefined;
}>;

/**
 * One row's ask of `texts` for the text of `hash`, made from what `text`
 * holds as it is subscribed, and its listener told once the answer is there;
 * an answer that comes after it lets go tells nothing.
 */
export const askText = (
	texts: ThumbnailTexts,
	hash: string,
	text: Readonly<RefObject<string>>
): AskedText => {
	const answer = cell<string | undefined>(undefined);
	return {
		subscribe: (listener) => {
			const asked = texts.textOf(text.current, hash);
			if (typeof asked === 'string') {
				answer.current = asked;
				listener();
				return () => undefined;
			}
			const live = cell(true);
			void asked.then((made) => {
				if (!live.current) return;
				answer.current = made;
				listener();
			});
			return () => {
				live.current = false;
			};
		},
		peek: () => answer.current,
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
