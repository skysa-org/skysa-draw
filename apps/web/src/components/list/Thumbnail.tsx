import { isDrawingText } from '@skysa/draw-core';
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';

import { useLatest } from '../../hooks/useLatest.js';
import { useDb } from '../../store/database.js';
import {
	type AskedText,
	askText,
	type ThumbnailTexts,
	thumbnailTextsOf,
} from './thumbnailTexts.js';
import { type ObjectUrlCache, thumbnailUrls } from './thumbnailUrls.js';

/**
 * Whether the element has come near the screen, once: from then on it stays
 * so, and its picture with it, so a scroll back makes nothing again. Where
 * the browser has no `IntersectionObserver`, at once.
 */
const useSeen = (): readonly [boolean, (element: Element | null) => (() => void) | undefined] => {
	const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined');
	const box = useCallback(
		(element: Element | null) => {
			if (seen || element === null) return undefined;
			const observer = new IntersectionObserver(
				(entries) => {
					if (!entries.some((entry) => entry.isIntersecting)) return;
					observer.disconnect();
					setSeen(true);
				},
				// A screen's worth ahead, so a picture is there as its row scrolls in.
				{ rootMargin: '100% 0px' }
			);
			observer.observe(element);
			return () => {
				observer.disconnect();
			};
		},
		[seen]
	);
	return [seen, box];
};

const unasked: AskedText = { subscribe: () => () => undefined, peek: () => undefined };

/**
 * The text the picture is drawn from (`thumbnailTexts`), once `active`: the
 * drawing's own, or one with small stand-ins for its large pictures, once
 * that is made; `undefined` until then. Asked for again only for another
 * hash, as `useHeldUrl` makes a URL.
 */
const useThumbnailText = (
	hash: string | undefined,
	text: string,
	texts: ThumbnailTexts
): string | undefined => {
	const latestText = useLatest(text);
	const asked = useMemo(
		() => (hash === undefined ? unasked : askText(texts, hash, latestText)),
		[hash, texts, latestText]
	);
	return useSyncExternalStore(asked.subscribe, asked.peek);
};

/**
 * The URL for the drawing's text while the row holds it (`thumbnailUrls`),
 * made from `text` the first time `key` is asked for, and let go of as the
 * row goes or asks for another key: `undefined` until then, and for no key.
 */
const useHeldUrl = (
	key: string | undefined,
	text: string,
	urls: ObjectUrlCache
): ((img: HTMLImageElement | null) => (() => void) | undefined) =>
	useCallback(
		(img: HTMLImageElement | null) => {
			if (key === undefined || img === null) return undefined;
			const hold = urls.acquire(key, () => new Blob([text], { type: 'image/svg+xml' }));
			img.setAttribute('src', hold.url);
			return () => {
				hold.release();
			};
		},
		[key, text, urls]
	);

/**
 * A drawing's picture in its row of the list
 * (docs/decisions/0010-the-address-and-thumbnails.md): its SVG text as the
 * row has it, shown through an `<img>` of a `blob:` URL, which the browser
 * draws with no script of the file's running, no reach into the page and
 * nothing fetched from elsewhere (docs/ARCHITECTURE.md §9). Never put into the
 * DOM, never parsed here, never written: the row's text is only read, so a
 * drawing shown is never made dirty.
 *
 * Made only once its row comes near the screen (`useSeen`), and kept by the
 * text's hash (`contentHash`), so a drawing changed has a new picture and one
 * scrolled past keeps its own. Drawn from the text with each large picture in
 * its own bytes swapped for a small stand-in (`thumbnailTexts`), so a photo's
 * megabytes are neither copied into the blob nor decoded for 40 px. A file
 * that is no SVG document, or one the browser cannot draw, is a plain box of
 * the same size.
 *
 * Decorative to a screen reader: the row's name is the drawing's title.
 */
export const Thumbnail = ({
	text,
	hash,
	urls = thumbnailUrls,
	texts,
}: Readonly<{
	text: string;
	/** The text's hash, which names the picture made of it. */
	hash: string;
	urls?: ObjectUrlCache;
	/** Where the text the picture is drawn from comes from; the database's, where not given. */
	texts?: ThumbnailTexts;
}>) => {
	const db = useDb();
	const [seen, box] = useSeen();
	const readable = useMemo(() => isDrawingText(text), [text]);
	const drawn = useThumbnailText(
		seen && readable ? hash : undefined,
		text,
		texts ?? thumbnailTextsOf(db)
	);
	const held = useHeldUrl(drawn === undefined ? undefined : hash, drawn ?? '', urls);
	// The hash whose picture the browser could not draw.
	const [broken, setBroken] = useState<string>();
	const unreadable = !readable || broken === hash;
	return (
		<span
			ref={box}
			className="drawing-thumb"
			data-unreadable={unreadable || undefined}
			aria-hidden="true"
		>
			{drawn !== undefined && !unreadable && (
				<img
					ref={held}
					alt=""
					decoding="async"
					draggable={false}
					onError={() => {
						setBroken(hash);
					}}
				/>
			)}
		</span>
	);
};
