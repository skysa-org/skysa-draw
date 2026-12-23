import { createStore } from '@skysa/client';
import { cell } from '@skysa/storage';

import type { DrawDatabase } from './db.js';

// https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria
// https://web.dev/articles/persistent-storage
// https://webkit.org/blog/14403/updates-to-storage-policy/

/** The two calls this module makes of `navigator.storage`. */
export interface StorageKeeper {
	/** Whether the browser has already agreed. Never prompts. */
	readonly persisted: () => Promise<boolean>;
	/** Ask it to. May prompt (Firefox). */
	readonly persist: () => Promise<boolean>;
}

/**
 * The browser's own, or nothing where it has none — an old browser, a page
 * that is not a secure context, and jsdom, which is why every caller is handed
 * this rather than reaching for `navigator` itself. None counts as not kept.
 *
 * Wrapped rather than handed over: the interface's property signatures let a
 * caller take `persist` off it and call it alone, which on the real
 * `StorageManager` throws "Illegal invocation" and on a test's plain object
 * works, so no test would ever say so.
 */
export const browserKeeper = (): StorageKeeper | undefined => {
	const storage = (globalThis.navigator as Navigator | undefined)?.storage as
		Partial<StorageManager> | undefined;
	if (typeof storage?.persist !== 'function' || typeof storage.persisted !== 'function') {
		return undefined;
	}
	const manager = storage as StorageManager;
	return { persisted: () => manager.persisted(), persist: () => manager.persist() };
};

type Kept = 'unknown' | 'kept' | 'not-kept';

type Occasion = 'first-drawing' | 'installed';

/** Set once the `first-drawing` request has been made on this device. */
export const KEEP_ASKED_KEY = 'storage.keepAsked';

export interface Keeping {
	readonly state: () => Kept;
	readonly subscribe: (listener: () => void) => () => void;
	/** Find out what the browser has decided, without asking it anything. */
	readonly check: () => Promise<void>;
	/**
	 * Ask it to keep the store, unless it already does or, for a first drawing, has
	 * been asked before. Never rejects: a failure counts as not kept.
	 */
	readonly ask: (db: Pick<DrawDatabase, 'prefs'>, occasion: Occasion) => Promise<void>;
}

/**
 * One answer for the whole tab. The request is made where a drawing is created
 * and the answer is shown in the storage panel, which are two components that
 * know nothing of each other, so the answer is held here and both read it.
 *
 * `keeper` is asked on every call rather than once, so a test can stand in for
 * `navigator.storage` after the module has loaded.
 */
export const createKeeping = (keeper: () => StorageKeeper | undefined): Keeping => {
	const kept = createStore<Kept>('unknown');
	const { set } = kept;

	const decided = async (storage: StorageKeeper | undefined): Promise<boolean> =>
		storage === undefined ? false : storage.persisted().catch(() => false);

	const request = async (
		db: Pick<DrawDatabase, 'prefs'>,
		occasion: Occasion
	): Promise<boolean> => {
		const storage = keeper();
		if (await decided(storage)) return true;
		if (storage === undefined) return false;
		if (occasion === 'first-drawing') {
			if ((await db.prefs.get(KEEP_ASKED_KEY)) !== undefined) return false;
			await db.prefs.put({ key: KEEP_ASKED_KEY, value: new Date().toISOString() });
		}
		return storage.persist();
	};

	const check = async () => {
		set((await decided(keeper())) ? 'kept' : 'not-kept');
	};

	const shown = () => {
		if (document.visibilityState === 'visible') void check();
	};

	const listening = cell(0);

	return {
		state: kept.get,
		subscribe: (listener) => {
			const stop = kept.subscribe(listener);
			listening.current += 1;
			if (listening.current === 1) {
				void check();
				document.addEventListener('visibilitychange', shown);
			}
			return () => {
				stop();
				listening.current -= 1;
				if (listening.current === 0)
					document.removeEventListener('visibilitychange', shown);
			};
		},
		check,
		ask: async (db, occasion) => {
			set((await request(db, occasion).catch(() => false)) ? 'kept' : 'not-kept');
		},
	};
};

/** The tab's own, over `navigator.storage`. */
export const keeping = createKeeping(browserKeeper);
