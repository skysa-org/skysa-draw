import { setTimer } from '@skysa/client';
import { type Cell, cell } from '@skysa/storage';

import type { Cancel } from '../../lib/timers.js';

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

interface HeldUrl {
	readonly url: string;
	readonly release: () => void;
}

export interface ObjectUrlCache {
	/**
	 * The URL for `key`, made from `blob()` if there is none: `blob` is only
	 * called then, so a row hands over text it has not wrapped yet.
	 */
	readonly acquire: (key: string, blob: () => Blob) => HeldUrl;
}

const THUMBNAIL_URL_GRACE_MS = 30_000;

interface Entry {
	readonly url: string;
	readonly holds: Cell<number>;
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
