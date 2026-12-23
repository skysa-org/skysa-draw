import { type EmbeddedPicture, embeddedPictures, withPictureHrefs } from '@skysa/draw-core';
import { cell } from '@skysa/storage';

import { browserShrink, canShrink, type Shrink } from '../../drawing/panels/previewPictures.js';
import type { DrawDatabase } from '../../store/db.js';
import { watchThumbnailSweeps } from '../../store/thumbnails.js';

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

const OWN = Symbol('own text');
type Own = typeof OWN;

const THUMBNAIL_TEXTS_KEPT = 300;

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
	store: Pick<DrawDatabase, 'thumbnails' | 'drawings' | 'transaction'>;
	shrink: Shrink | undefined;
	kept?: number;
	now?: () => number;
}>;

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
	const page = new Map<string, string | Promise<string> | Own>();
	const inTurn = limited(SHRINKS_AT_ONCE);

	const onPage = (hash: string, text: string | Promise<string> | Own): void => {
		page.delete(hash);
		page.set(hash, text);
		[...page.keys()].slice(0, Math.max(0, page.size - kept)).forEach((old) => {
			page.delete(old);
		});
	};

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
			const rest = text.length - pictures.reduce((sum, { from, to }) => sum + (to - from), 0);
			if (pictures.length === 0 || rest > THUMBNAIL_TEXT_MOST) return text;
			const made = madeFor(shrink, text, hash, pictures).catch((): Own => OWN);
			const making = made.then((answer) => (answer === OWN ? text : answer));
			onPage(hash, making);
			void made.then((answer) => {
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
 * One row's ask of `texts` for the text of `hash`, made from what `text` gives
 * as it is subscribed, and its listener told once the answer is there;
 * an answer that comes after it lets go tells nothing.
 */
export const askText = (texts: ThumbnailTexts, hash: string, text: () => string): AskedText => {
	const answer = cell<string | undefined>(undefined);
	return {
		subscribe: (listener) => {
			const asked = texts.textOf(text(), hash);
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
	watchThumbnailSweeps(db, made);
	return made;
};
