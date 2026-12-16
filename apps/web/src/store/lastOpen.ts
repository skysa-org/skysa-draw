import { z } from 'zod';

import type { DrawDatabase } from './db.js';
import { readJson, sourceKey } from './prefs.js';

/**
 * Where the user was, per source, on this device: the folder open last, which
 * the app opens when nothing more specific asks, the URL naming nothing or a
 * source just shown (docs/decisions/0007-folders.md, "Kept on this device").
 * In `prefs`, so it never leaves the device: two devices reading the same
 * drawings are two places. Carried over, the folder only, from skysa-notes'
 * `store/lastOpen.ts` at `2e8d6a3528b203d7825576c53fbf1d581af22325`, which
 * also keeps the note open last in each notebook: a drawing here opens only
 * when it is chosen.
 */

const stored = z.object({ folder: z.string().optional() });

const keyFor = (connectionId: string): string => sourceKey('lastOpen', connectionId);

/** The folder open last in a source, if one is remembered. `ROOT` is All drawings. */
export const getLastFolder = (
	db: Pick<DrawDatabase, 'prefs'>,
	connectionId: string
): Promise<string | undefined> =>
	db.prefs.get(keyFor(connectionId)).then((row) => readJson(row?.value, stored)?.folder);

/** Remember `folder` as the one open in this source; nothing is written where nothing changes. */
export const rememberFolder = (
	db: DrawDatabase,
	connectionId: string,
	folder: string
): Promise<void> =>
	db.transaction('rw', db.prefs, async () => {
		const row = await db.prefs.get(keyFor(connectionId));
		const value = JSON.stringify({ ...readJson(row?.value, stored), folder });
		if (value !== row?.value) await db.prefs.put({ key: keyFor(connectionId), value });
	});

/**
 * A source's place, with the places of the sources it is taking in
 * (`store/sourcePrefs.ts`): its own folder where it has one, else the first
 * carried that names one.
 */
export const mergeLastOpen = (
	own: string | undefined,
	carried: readonly string[]
): string | undefined => {
	if (readJson(own, stored)?.folder !== undefined) return own;
	return carried.find((value) => readJson(value, stored)?.folder !== undefined) ?? own;
};
