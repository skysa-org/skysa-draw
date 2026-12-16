import { isDrawingText } from '@skysa/draw-core';
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';

import { type ObjectUrlCache, thumbnailUrls } from './thumbnailUrls.js';

/**
 * Whether the element has come near the screen, once: from then on it stays
 * so, and its picture with it, so a scroll back makes nothing again. Where
 * the browser has no `IntersectionObserver`, at once.
 */
const useSeen = (box: RefObject<Element | null>): boolean => {
	const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined');
	useEffect(() => {
		const element = box.current;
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
		return () => observer.disconnect();
	}, [seen, box]);
	return seen;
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
): string | undefined => {
	const [held, setHeld] = useState<Readonly<{ key: string; url: string }>>();
	const latestText = useRef(text);
	useEffect(() => {
		latestText.current = text;
	});
	useEffect(() => {
		if (key === undefined) return undefined;
		const hold = urls.acquire(
			key,
			() => new Blob([latestText.current], { type: 'image/svg+xml' })
		);
		setHeld({ key, url: hold.url });
		return () => {
			hold.release();
		};
	}, [key, urls]);
	return held !== undefined && held.key === key ? held.url : undefined;
};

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
 * scrolled past keeps its own. A file that is no SVG document, or one the
 * browser cannot draw, is a plain box of the same size.
 *
 * Decorative to a screen reader: the row's name is the drawing's title.
 */
export const Thumbnail = ({
	text,
	hash,
	urls = thumbnailUrls,
}: Readonly<{
	text: string;
	/** The text's hash, which names the picture made of it. */
	hash: string;
	urls?: ObjectUrlCache;
}>) => {
	const box = useRef<HTMLSpanElement>(null);
	const seen = useSeen(box);
	const readable = useMemo(() => isDrawingText(text), [text]);
	const url = useHeldUrl(seen && readable ? hash : undefined, text, urls);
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
			{url !== undefined && !unreadable && (
				<img
					src={url}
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
