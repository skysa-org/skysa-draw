import { setTimer } from '@skysa/client';
import { type Cell, cell } from '@skysa/storage';

import type { Cancel } from '../../lib/timers.js';

/**
 * The `blob:` URLs the drawing list's thumbnails are shown through
 * (docs/decisions/0010-the-address-and-thumbnails.md), one per drawing's
 * text, keyed by its `contentHash`, however many rows show it, and revoked
 * once nothing does. Adapted from skysa-notes' `lib/objectUrls.ts` (at
 * 2e8d6a3), which holds the files beside a note the same way.
 *
 * A `blob:` URL holds its bytes until it is revoked, for as long as the tab
 * lives, so every one made is let go of: when the drawing's text changes, its
 * row then asking for another hash, and when its row goes. But not the moment
 * its last row goes: a folder opened and opened again, or the list drawn
 * again in the editor's drawer, would make every picture again, so a URL
 * nothing holds lives `graceMs` more, and one asked for again inside that is
 * the same URL. A row scrolled out of view keeps its hold, so a scroll back
 * makes nothing.
 *
 * `create` and `revoke` are the seam: jsdom has no blob URLs.
 */

export interface ObjectUrlFactory {
	readonly create: (blob: Blob) => string;
	readonly revoke: (url: string) => void;
}

const browserObjectUrls: ObjectUrlFactory = {
	create: (blob) => URL.createObjectURL(blob),
	revoke: (url) => {
		URL.revokeObjectURL(url);
	},
};

/** One row's hold on a URL. */
interface HeldUrl {
	readonly url: string;
	/** Let go of it. Once: a second call does nothing. */
	readonly release: () => void;
}

export interface ObjectUrlCache {
	/**
	 * The URL for `key`, made from `blob()` if there is none: `blob` is only
	 * called then, so a row hands over text it has not wrapped yet.
	 */
	readonly acquire: (key: string, blob: () => Blob) => HeldUrl;
}

/** How long a URL nothing holds is kept, for a list drawn again meanwhile. */
const THUMBNAIL_URL_GRACE_MS = 30_000;

interface Entry {
	readonly url: string;
	/** Holds on it now. */
	readonly holds: Cell<number>;
	/** The revoke waiting out the grace, while nothing holds it. */
	readonly pending: Cell<Cancel | undefined>;
}

export const createObjectUrlCache = (
	factory: ObjectUrlFactory = browserObjectUrls,
	graceMs: number = THUMBNAIL_URL_GRACE_MS,
	timer: (run: () => void, ms: number) => Cancel = setTimer
): ObjectUrlCache => {
	const entries = new Map<string, Entry>();

	const forget = (key: string, entry: Entry) => {
		entry.pending.current?.();
		entries.delete(key);
		factory.revoke(entry.url);
	};

	const entryFor = (key: string, blob: () => Blob): Entry => {
		const known = entries.get(key);
		if (known !== undefined) return known;
		const made: Entry = {
			url: factory.create(blob()),
			holds: cell(0),
			pending: cell<Cancel | undefined>(undefined),
		};
		entries.set(key, made);
		return made;
	};

	/** One more hold on `entry`, and the revoke it was waiting on called off. */
	const hold = (key: string, entry: Entry): HeldUrl => {
		entry.pending.current?.();
		entry.pending.current = undefined;
		entry.holds.current += 1;
		const released = cell(false);
		return {
			url: entry.url,
			release: () => {
				if (released.current) return;
				released.current = true;
				entry.holds.current -= 1;
				// Held again by another row.
				if (entry.holds.current > 0) return;
				entry.pending.current = timer(() => {
					forget(key, entry);
				}, graceMs);
			},
		};
	};

	return { acquire: (key, blob) => hold(key, entryFor(key, blob)) };
};

/** The page's thumbnails, every list's. */
export const thumbnailUrls: ObjectUrlCache = createObjectUrlCache();
