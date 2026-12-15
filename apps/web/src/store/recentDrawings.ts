import { z } from 'zod';

import type { DrawDatabase, DrawingKey } from './db.js';
import { drawingRef } from './db.js';
import { isLive } from './rowStates.js';
import type { FoundDrawing } from './words.js';

/**
 * The drawings opened lately on this device, newest first: what the search
 * field offers before anything is typed in it (`SearchField`), so going back
 * to a drawing worked on a minute ago is a press on the field and one on its
 * name (docs/decisions/0008-search.md).
 *
 * Ported from skysa-notes' `store/recentNotes.ts` (at 2e8d6a3). One list for
 * every source, as search is one question across all of them, a drawing in it
 * named by its source and its id together. In `prefs`, so it never leaves the
 * device and is not synced; ids only — no title, no path — so a drawing
 * renamed or moved keeps its place in it, and nothing of what it says is
 * copied. A drawing of a source this device has let go is simply not found,
 * and is left out of the list.
 */

/** How many the field lists. */
export const RECENT_SHOWN = 8;

/**
 * How many are kept: more than are listed, so that a few deleted, or the one
 * on screen left out, still leave the list full.
 */
export const RECENT_KEPT = 20;

const KEY = 'recentDrawings';

const stored = z.array(z.tuple([z.string(), z.string()]));

/**
 * The list a row holds, whatever is in it: one written by a later version, or
 * hand-edited, is a list the app cannot use, and so the same as none.
 */
const read = (value: string | undefined): DrawingKey[] => {
	if (value === undefined) return [];
	try {
		const parsed = stored.safeParse(JSON.parse(value));
		return parsed.success ? parsed.data : [];
	} catch {
		return [];
	}
};

/** The drawings opened lately, as keys, newest first. */
export const getRecentKeys = async (db: Pick<DrawDatabase, 'prefs'>): Promise<DrawingKey[]> =>
	read((await db.prefs.get(KEY))?.value);

/**
 * Put a drawing at the head of the list, taking it out of wherever it was.
 * Read and written in one transaction, so two tabs opening drawings at once
 * each keep the other's; and not written at all where it is at the head
 * already, which is what reopening the app on the drawing it was left on asks.
 */
export const rememberRecent = async (
	db: DrawDatabase,
	connectionId: string,
	id: string
): Promise<void> => {
	const opened: DrawingKey = [connectionId, id];
	await db.transaction('rw', db.prefs, async () => {
		const row = await db.prefs.get(KEY);
		const after = [
			opened,
			...read(row?.value).filter(([source, each]) => source !== connectionId || each !== id),
		].slice(0, RECENT_KEPT);
		const value = JSON.stringify(after);
		if (value === row?.value) return;
		await db.prefs.put({ key: KEY, value });
	});
};

/**
 * The drawings to list, newest first: those still on the device and not
 * deleted, and not `skip` — the drawing on screen, as a `drawingRef`, which
 * there is no going back to. At most `RECENT_SHOWN`, each without its text,
 * as search holds them.
 */
export const listRecentDrawings = async (
	db: DrawDatabase,
	skip?: string
): Promise<FoundDrawing[]> => {
	const rows = await db.drawings.bulkGet(await getRecentKeys(db));
	return rows
		.flatMap((row): FoundDrawing[] => {
			if (row === undefined || !isLive(row) || drawingRef(row) === skip) return [];
			const { text: _text, ...drawing } = row;
			return [drawing];
		})
		.slice(0, RECENT_SHOWN);
};
