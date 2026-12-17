import { createStore, setTimer, sleep } from '@skysa/client';
import { cell } from '@skysa/storage';
import type Dexie from 'dexie';

import type { Cancel } from '../lib/timers.js';
import { flushEditors } from './heldEdits.js';

/**
 * `waiting` is the other side: this tab asked for an upgrade and an older one
 * has not let go yet, so every read here hangs until it does.
 */
export type TabState = 'current' | 'waiting' | 'stale';

/** How long the upgrade is kept waiting for writes that are under way. */
export const CLOSE_GRACE_MS = 2000;

const WAITING_NOTICE_MS = 1000;

const tab = createStore<TabState>('current');

const publish = (next: TabState) => {
	if (tab.get() === 'stale') return;
	tab.set(next);
};

export const tabState = (): TabState => tab.get();

/** For the gate over the page that says it (`StaleTabGate`). */
export const subscribeTabState = tab.subscribe;

const retire = (db: Dexie, wait: boolean) => {
	publish('stale');
	const work = wait ? flushEditors() : [];
	if (work.length === 0) {
		db.close();
		return;
	}
	const grace = sleep(CLOSE_GRACE_MS);
	void Promise.race([Promise.all(work), grace]).then(() => {
		db.close();
	});
};

const upgradedElsewhere = (db: Dexie): boolean =>
	((db.backendDB() as IDBDatabase | null)?.version ?? 0) >= (db.verno + 1) * 10;

export const watchForNewerTab = (db: Dexie): void => {
	db.on('versionchange', (event) => {
		if (event.newVersion === null) return undefined;
		retire(db, true);
		return false;
	});

	const notice = cell<Cancel | null>(null);
	db.on('blocked', () => {
		notice.current ??= setTimer(() => {
			publish('waiting');
		}, WAITING_NOTICE_MS);
	});
	db.on(
		'ready',
		() => {
			notice.current?.();
			notice.current = null;
			if (upgradedElsewhere(db)) {
				retire(db, false);
				return;
			}
			publish('current');
		},
		true
	);
};
