import { afterEach, describe, expect, it, vi } from 'vitest';

import {
	browserKeeper,
	createKeeping,
	KEEP_ASKED_KEY,
	type StorageKeeper,
} from '../../src/store/keeping.js';
import { freshDatabase } from '../support/db.js';

/**
 * Asking the browser to keep the store, through the seam that stands in for
 * `navigator.storage` — which jsdom does not have, and which in a real browser
 * would put a prompt in front of a test.
 */

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/** A browser that has decided `already`, and answers a request with `answer`. */
const browser = (already: boolean, answer = false) => {
	const kept = { current: already };
	const keeper = {
		persisted: vi.fn(() => Promise.resolve(kept.current)),
		persist: vi.fn(() => {
			kept.current = answer;
			return Promise.resolve(answer);
		}),
	} satisfies StorageKeeper;
	return keeper;
};

describe('asking the browser to keep the store', () => {
	it('asks on the first drawing, and is kept when the browser agrees', async () => {
		const db = freshDatabase();
		const keeper = browser(false, true);
		const keeping = createKeeping(() => keeper);

		await keeping.ask(db, 'first-drawing');

		expect(keeper.persist).toHaveBeenCalledTimes(1);
		expect(keeping.state()).toBe('kept');
	});

	it('asks once for a first drawing, and takes a "no" as the answer', async () => {
		const db = freshDatabase();
		const keeper = browser(false, false);
		const keeping = createKeeping(() => keeper);

		await keeping.ask(db, 'first-drawing');
		await keeping.ask(db, 'first-drawing');

		expect(keeper.persist).toHaveBeenCalledTimes(1);
		expect(keeping.state()).toBe('not-kept');
		// Remembered on the device, so a reload does not ask again either.
		expect(await db.prefs.get(KEEP_ASKED_KEY)).toBeDefined();
		await createKeeping(() => keeper).ask(db, 'first-drawing');
		expect(keeper.persist).toHaveBeenCalledTimes(1);
	});

	it('asks again once the app is installed, whatever it said before', async () => {
		const db = freshDatabase();
		const keeper = browser(false, false);
		const keeping = createKeeping(() => keeper);
		await keeping.ask(db, 'first-drawing');
		keeper.persist.mockImplementation(() => Promise.resolve(true));

		await keeping.ask(db, 'installed');

		expect(keeper.persist).toHaveBeenCalledTimes(2);
		expect(keeping.state()).toBe('kept');
	});

	it('does not ask where the browser already keeps the store', async () => {
		const db = freshDatabase();
		const keeper = browser(true);
		const keeping = createKeeping(() => keeper);

		await keeping.ask(db, 'first-drawing');
		await keeping.ask(db, 'installed');

		expect(keeper.persist).not.toHaveBeenCalled();
		expect(keeping.state()).toBe('kept');
		// Nor does it spend the one request a first drawing gets.
		expect(await db.prefs.get(KEEP_ASKED_KEY)).toBeUndefined();
	});

	it('counts a browser without the API as not keeping it, and asks nothing', async () => {
		const db = freshDatabase();
		const keeping = createKeeping(() => undefined);

		await keeping.ask(db, 'first-drawing');

		expect(keeping.state()).toBe('not-kept');
		expect(await db.prefs.get(KEEP_ASKED_KEY)).toBeUndefined();
	});

	it('does not spend the first-drawing request on an install', async () => {
		const db = freshDatabase();
		const keeper = browser(false, false);
		const keeping = createKeeping(() => keeper);

		await keeping.ask(db, 'installed');
		expect(await db.prefs.get(KEEP_ASKED_KEY)).toBeUndefined();
		await keeping.ask(db, 'first-drawing');

		expect(keeper.persist).toHaveBeenCalledTimes(2);
	});

	it('counts a store that cannot read or write the pref as not kept, and does not throw', async () => {
		const db = freshDatabase();
		const keeper = browser(false, true);
		const keeping = createKeeping(() => keeper);
		// A full disk: the case this whole module is about.
		vi.spyOn(db.prefs, 'put').mockRejectedValue(new DOMException('full', 'QuotaExceededError'));

		await expect(keeping.ask(db, 'first-drawing')).resolves.toBeUndefined();

		expect(keeping.state()).toBe('not-kept');
		expect(keeper.persist).not.toHaveBeenCalled();
	});

	it('counts a browser that fails to answer as not keeping it', async () => {
		const db = freshDatabase();
		const keeping = createKeeping(() => ({
			persisted: () => Promise.reject(new Error('SecurityError')),
			persist: () => Promise.reject(new Error('SecurityError')),
		}));

		await keeping.ask(db, 'first-drawing');

		expect(keeping.state()).toBe('not-kept');
	});
});

describe('finding out whether the store is kept', () => {
	it('is unknown until it has asked, then says what the browser said, without a request', async () => {
		const keeper = browser(false);
		const keeping = createKeeping(() => keeper);
		expect(keeping.state()).toBe('unknown');

		await keeping.check();
		expect(keeping.state()).toBe('not-kept');

		keeper.persisted.mockImplementation(() => Promise.resolve(true));
		await keeping.check();
		expect(keeping.state()).toBe('kept');
		expect(keeper.persist).not.toHaveBeenCalled();
	});

	it('tells whoever is listening when the answer changes, and only then', async () => {
		const keeper = browser(false);
		const keeping = createKeeping(() => keeper);
		const heard = vi.fn();
		const stop = keeping.subscribe(heard);

		await keeping.check();
		await keeping.check();
		expect(heard).toHaveBeenCalledTimes(1);

		stop();
		keeper.persisted.mockImplementation(() => Promise.resolve(true));
		await keeping.check();
		expect(heard).toHaveBeenCalledTimes(1);
	});
});

describe('looking at whether the store is kept', () => {
	it('finds out as the first look begins, and again as the tab comes back into view', async () => {
		const keeper = browser(false);
		const keeping = createKeeping(() => keeper);
		const adding = vi.spyOn(document, 'addEventListener');
		const removing = vi.spyOn(document, 'removeEventListener');

		const first = keeping.subscribe(() => undefined);
		const second = keeping.subscribe(() => undefined);
		await vi.waitFor(() => {
			expect(keeping.state()).toBe('not-kept');
		});
		expect(keeper.persisted).toHaveBeenCalledTimes(1);
		expect(adding.mock.calls.filter(([type]) => type === 'visibilitychange')).toHaveLength(1);

		keeper.persisted.mockImplementation(() => Promise.resolve(true));
		document.dispatchEvent(new Event('visibilitychange'));
		await vi.waitFor(() => {
			expect(keeping.state()).toBe('kept');
		});

		first();
		expect(removing.mock.calls.filter(([type]) => type === 'visibilitychange')).toHaveLength(0);
		second();
		expect(removing.mock.calls.filter(([type]) => type === 'visibilitychange')).toHaveLength(1);
		document.dispatchEvent(new Event('visibilitychange'));
		expect(keeper.persisted).toHaveBeenCalledTimes(2);
	});
});

describe("the browser's own", () => {
	it('is nothing where there is no `navigator.storage`, as in jsdom', () => {
		expect(browserKeeper()).toBeUndefined();
	});

	it('is nothing where the storage manager cannot persist', () => {
		vi.stubGlobal('navigator', { storage: { estimate: () => Promise.resolve({}) } });
		expect(browserKeeper()).toBeUndefined();
	});

	it("calls through to the browser's storage manager where it can, on the manager", async () => {
		const storage = {
			persisted: vi.fn(() => Promise.resolve(true)),
			persist: vi.fn(() => Promise.resolve(false)),
		};
		vi.stubGlobal('navigator', { storage });
		const keeper = browserKeeper();
		expect(keeper).toBeDefined();
		// Taken off the keeper and called alone, as a caller is free to: the
		// real `StorageManager` throws "Illegal invocation" unless called on
		// itself.
		const { persisted, persist } = keeper ?? expect.unreachable();

		expect(await persisted()).toBe(true);
		expect(await persist()).toBe(false);
		expect(storage.persisted.mock.contexts[0]).toBe(storage);
		expect(storage.persist.mock.contexts[0]).toBe(storage);
	});
});
