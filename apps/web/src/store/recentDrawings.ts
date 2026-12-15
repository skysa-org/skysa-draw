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
 * copied. A drawing moved to another source, or given another id there,
 * keeps its place (`carryRecent`), and a source let go of takes its drawings
 * out of the list (`forgetRecentOf`).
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
 * Rewrite the list, and not at all where nothing changes, inside the caller's
 * transaction, which is the one moving or forgetting a source's rows: as
 * skysa-notes' `rewrite`, a promise of Dexie's own rather than an `async`
 * function's, which a transaction does not follow and commits early under.
 */
const rewrite = (
	db: Pick<DrawDatabase, 'prefs'>,
	change: (keys: readonly DrawingKey[]) => DrawingKey[]
): Promise<unknown> =>
	db.prefs.get(KEY).then((row) => {
		const value = JSON.stringify(change(read(row?.value)));
		const same = row === undefined ? value === '[]' : value === row.value;
		return same ? undefined : db.prefs.put({ key: KEY, value });
	});

/** A source let go of on this device: its drawings leave the list. */
export const forgetRecentOf = (
	db: Pick<DrawDatabase, 'prefs'>,
	connectionId: string
): Promise<unknown> => rewrite(db, (keys) => keys.filter(([source]) => source !== connectionId));

/**
 * Drawings moved from source `from` to `target` (`moveRowsTo` in
 * `store/connection.ts`), as the first account takes the device's own pile in
 * or a detached source is resumed: each keeps its place in the list, under the
 * source it is in now and the id it has there, `moved` from each id it had.
 * Where the rows were copied and are kept in `from` as well (`kept`), as a
 * first import keeps the pile until it is done, the place is held under both,
 * and whichever source is let go takes its own with it. Where that names a
 * drawing twice, the newer place is the one kept.
 */
export const carryRecent = (
	db: Pick<DrawDatabase, 'prefs'>,
	{
		from,
		target,
		moved,
		kept,
	}: Readonly<{ from: string; target: string; moved: ReadonlyMap<string, string>; kept: boolean }>
): Promise<unknown> =>
	rewrite(db, (keys) => {
		const carried = keys.flatMap(([source, id]): DrawingKey[] => {
			const now = source === from ? moved.get(id) : undefined;
			if (now === undefined) return [[source, id]];
			return kept
				? [
						[source, id],
						[target, now],
					]
				: [[target, now]];
		});
		return carried.filter(
			([source, id], at) =>
				carried.findIndex(([other, otherId]) => other === source && otherId === id) === at
		);
	});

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
