import type { Table } from 'dexie';

import type { DrawDatabase } from './db.js';

type Tables = Table[];

/**
 * Every writer in `store/drawings.ts` and `store/folders.ts` opens this,
 * whether or not it touches every table in it: one caller wraps several
 * writers in a transaction of its own, and the sync store's batch writes
 * under the same list. The files are in it because a folder's delete takes
 * the files in it.
 */
export const writerTables = (db: DrawDatabase): Tables => [
	db.drawings,
	db.folders,
	db.opQueue,
	db.syncState,
	db.prefs,
	db.files,
	db.fileBytes,
];

/**
 * Everything a source has on this device: what it is moved, detached or let go
 * with. The credential too, so that a source let go loses its rows and the
 * key to its account together.
 */
export const sourceTables = (db: DrawDatabase): Tables => [...writerTables(db), db.credentials];
