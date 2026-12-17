import type Dexie from 'dexie';
import { liveQuery } from 'dexie';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDatabase, type DrawDatabase, watchTab } from '../../src/store/db.js';
import { beforeClosing } from '../../src/store/heldEdits.js';
import { tabState } from '../../src/store/staleTab.js';
import { deleteAfterTest, watchedDatabase } from '../support/db.js';

afterEach(() => {
	vi.restoreAllMocks();
});

const thisTab = async (): Promise<DrawDatabase> => {
	const db = watchedDatabase();
	await db.prefs.put({ key: 'before', value: 'kept' });
	return db;
};

const freeze = () => {
	document.dispatchEvent(new Event('freeze'));
};

describe('a tab the browser freezes', { shuffle: false }, () => {
	it('is watched for only on the database the tab is watched through', () => {
		const added = vi.spyOn(document, 'addEventListener');
		const removed = vi.spyOn(document, 'removeEventListener');
		const freezes = (spy: typeof added) =>
			spy.mock.calls.filter(([type]) => type === 'freeze').map(([, listener]) => listener);

		const db = createDatabase(`frozen-${crypto.randomUUID()}`);
		deleteAfterTest(db);
		expect(freezes(added)).toEqual([]);

		const stop = watchTab(db);
		expect(freezes(added)).toHaveLength(1);
		stop();
		expect(freezes(removed)).toEqual(freezes(added));
	});

	it('lets go of the database as it is frozen', async () => {
		const db = await thisTab();
		expect(db.isOpen()).toBe(true);

		freeze();

		expect(db.isOpen()).toBe(false);
	});

	it('opens it again before anything asked of it afterward reads it', async () => {
		const db = await thisTab();
		freeze();
		const open = vi.spyOn(indexedDB, 'open');

		expect(await db.prefs.get('before')).toEqual({ key: 'before', value: 'kept' });

		expect(open).toHaveBeenCalledOnce();
		expect(db.isOpen()).toBe(true);
		await db.prefs.put({ key: 'after', value: 'written' });
		expect(await db.prefs.get('after')).toEqual({ key: 'after', value: 'written' });
	});

	it('is let alone while it is opening, and lets go once it is open', async () => {
		const db = watchedDatabase();
		db.on('populate', () => {
			freeze();
		});

		await db.open();

		expect(db.isOpen()).toBe(true);
		await db.prefs.put({ key: 'after', value: 'written' });
		expect(await db.prefs.get('after')).toEqual({ key: 'after', value: 'written' });
		freeze();
		expect(db.isOpen()).toBe(false);
	});

	it('goes on hearing of what other tabs write', async () => {
		const db = await thisTab();
		const seen: unknown[] = [];
		const watching = liveQuery(() => db.prefs.get('shared')).subscribe((row) => {
			seen.push(row?.value);
		});
		await vi.waitFor(() => {
			expect(seen).toEqual([undefined]);
		});

		freeze();
		const other = createDatabase(db.name);
		deleteAfterTest(other);
		await other.prefs.put({ key: 'shared', value: 'from the other tab' });

		try {
			await vi.waitFor(() => {
				expect(seen.at(-1)).toBe('from the other tab');
			});
		} finally {
			watching.unsubscribe();
		}
	});

	it('is let alone while it is out of date and finishing its writes', async () => {
		const db = await thisTab();
		const held: { release: () => void } = { release: () => undefined };
		const release = beforeClosing(
			() =>
				new Promise<void>((resolve) => {
					held.release = resolve;
				})
		);
		const newer = createDatabase(db.name) as Dexie;
		newer.version(99).stores({ somethingNew: 'id' });
		deleteAfterTest(newer);
		const upgraded = newer.open();
		await vi.waitFor(() => {
			expect(tabState()).toBe('stale');
		});

		freeze();

		expect(db.isOpen()).toBe(true);
		held.release();
		await upgraded;
		release();
		expect(db.isOpen()).toBe(false);
		await expect(db.prefs.get('before')).rejects.toMatchObject({ name: 'DatabaseClosedError' });
	});
});
