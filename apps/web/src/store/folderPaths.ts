import { isWithin, rebasePath } from '@skysa/storage';
import type { PromiseExtended } from 'dexie';
import { z } from 'zod';

import type { DrawDatabase } from './db.js';
import { readJson, sourceKey, type SourcePref } from './prefs.js';

/**
 * Some of a source's folders, by path, as this device keeps them in `prefs`:
 * the ones open in the sidebar (`openFolders.ts`) and the ones pinned to the
 * top or the bottom of their level (`pins.ts`). How one device has its tree
 * is that device's, and each source is its own folders, so one row per source
 * and none synced (docs/decisions/0007-folders.md, "Kept on this device").
 *
 * Kept by path, and so moved with the folder when it is renamed or moved and
 * let go of when it is deleted, each in the transaction that changes the
 * paths: in `store/folders.ts` and by a pull (`sync/store.ts`). Oldest added
 * first out past `limit`. Carried over from skysa-notes' `notebookPaths.ts` at
 * `2e8d6a3528b203d7825576c53fbf1d581af22325`, its writes made Dexie's own
 * promises, since they run a layer or two inside the transaction that moves.
 */
export interface FolderPaths {
	readonly get: (
		db: Pick<DrawDatabase, 'prefs'>,
		connectionId: string
	) => PromiseExtended<string[]>;
	/**
	 * Add or take away `paths`. Read and written in one transaction, so two tabs
	 * changing it at once each keep the other's.
	 */
	readonly set: (
		db: DrawDatabase,
		connectionId: string,
		paths: readonly string[],
		on: boolean
	) => Promise<void>;
	/** A folder has moved from `from` to `to`, and every folder inside it. */
	readonly move: (
		db: Pick<DrawDatabase, 'prefs'>,
		connectionId: string,
		from: string,
		to: string
	) => PromiseExtended<unknown>;
	/** A folder is gone, and every folder inside it. */
	readonly forget: (
		db: Pick<DrawDatabase, 'prefs'>,
		connectionId: string,
		gone: string
	) => PromiseExtended<unknown>;
}

const stored = z.array(z.string());

/** Whatever is in the row: one the app cannot read is none. */
const read = (value: string | undefined): string[] => readJson(value, stored) ?? [];

export const folderPaths = (name: SourcePref, limit: number): FolderPaths => {
	const keyFor = (connectionId: string): string => sourceKey(name, connectionId);

	const get = (db: Pick<DrawDatabase, 'prefs'>, connectionId: string) =>
		db.prefs.get(keyFor(connectionId)).then((row) => read(row?.value));

	const write = (
		db: Pick<DrawDatabase, 'prefs'>,
		connectionId: string,
		paths: readonly string[]
	) => db.prefs.put({ key: keyFor(connectionId), value: JSON.stringify(paths.slice(-limit)) });

	return {
		get,
		set: (db, connectionId, paths, on) =>
			db.transaction('rw', db.prefs, async () => {
				const asked = new Set(paths);
				const others = (await get(db, connectionId)).filter((path) => !asked.has(path));
				// Put back at the end, so one added again is the newest in the
				// order the limit drops from.
				await write(db, connectionId, on ? [...others, ...asked] : others);
			}),
		move: (db, connectionId, from, to) =>
			get(db, connectionId).then((kept) =>
				kept.some((path) => isWithin(path, from))
					? // Once each: a path already kept at `to` is one the move lands on.
						write(db, connectionId, [
							...new Set(
								kept.map((path) =>
									isWithin(path, from) ? rebasePath(path, from, to) : path
								)
							),
						])
					: undefined
			),
		forget: (db, connectionId, gone) =>
			get(db, connectionId).then((kept) =>
				kept.some((path) => isWithin(path, gone))
					? write(
							db,
							connectionId,
							kept.filter((path) => !isWithin(path, gone))
						)
					: undefined
			),
	};
};
