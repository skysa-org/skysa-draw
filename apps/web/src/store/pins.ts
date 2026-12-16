import { isWithin } from '@skysa/storage';
import type { PromiseExtended } from 'dexie';
import { z } from 'zod';

import type { DrawDatabase, DrawingKey } from './db.js';
import { type FolderPaths, folderPaths } from './folderPaths.js';
import { readJson, sourceKey } from './prefs.js';
import { rowsOf } from './rows.js';
import { isLive } from './rowStates.js';
import type { FolderPin } from './tree.js';

/**
 * Folders and drawings pinned, per source, on this device
 * (docs/decisions/0007-folders.md, "Kept on this device"; skysa-notes' record
 * 0005). A pinned folder comes first among the folders beside it, or last
 * where it is pinned to the bottom; a pinned drawing first in its group of the
 * list. Neither is synced: a provider has nowhere to keep it but the drawing
 * itself, and the SVG is the drawing. Carried over from skysa-notes'
 * `store/pins.ts` at `2e8d6a3528b203d7825576c53fbf1d581af22325`.
 */

/** How many of each kind of pin a source keeps (`store/sourcePrefs.ts` merges to it). */
export const PINS_KEPT = 500;

/**
 * Folders, by path, as open folders are kept (`folderPaths`): moved with a
 * folder renamed or moved, and let go of with one deleted. One list for each
 * end.
 */
const folders = {
	top: folderPaths('pinnedFolders', PINS_KEPT),
	bottom: folderPaths('bottomPinnedFolders', PINS_KEPT),
} as const satisfies Record<FolderPin, FolderPaths>;

/**
 * Pin a folder to the top or the bottom, or unpin it (`undefined`), letting go
 * of any pinned folder that is no longer there. Pinned to one end, it is no
 * longer pinned to the other. There as the tree has it: a row, a row inside
 * it, or a live drawing inside it.
 */
export const setFolderPin = (
	db: DrawDatabase,
	connectionId: string,
	path: string,
	pin: FolderPin | undefined
): Promise<void> =>
	db.transaction('rw', [db.prefs, db.folders, db.drawings], async () => {
		const [rows, drawings, top, bottom] = await Promise.all([
			rowsOf(db.folders, connectionId).toArray(),
			rowsOf(db.drawings, connectionId).toArray(),
			folders.top.get(db, connectionId),
			folders.bottom.get(db, connectionId),
		]);
		const inside = [
			...rows.map((folder) => folder.path),
			...drawings.filter(isLive).map((drawing) => drawing.path),
		];
		const there = (each: string) => inside.some((held) => isWithin(held, each));
		// This one, wherever it was pinned, and every one no longer there.
		const lettingGo = (kept: readonly string[]) =>
			kept.filter((each) => each === path || !there(each));
		await folders.top.set(db, connectionId, lettingGo(top), false);
		await folders.bottom.set(db, connectionId, lettingGo(bottom), false);
		if (pin !== undefined) await folders[pin].set(db, connectionId, [path], true);
	});

/** A folder moved: its pin, at either end, and those inside it, go with it. */
export const moveFolderPins = (
	db: Pick<DrawDatabase, 'prefs'>,
	connectionId: string,
	from: string,
	to: string
): PromiseExtended<unknown> =>
	folders.top
		.move(db, connectionId, from, to)
		.then(() => folders.bottom.move(db, connectionId, from, to));

/** A folder deleted: its pin, at either end, and those inside it, go. */
export const forgetFolderPins = (
	db: Pick<DrawDatabase, 'prefs'>,
	connectionId: string,
	gone: string
): PromiseExtended<unknown> =>
	folders.top
		.forget(db, connectionId, gone)
		.then(() => folders.bottom.forget(db, connectionId, gone));

/**
 * Drawings, by id, which a drawing keeps through a rename and a move, so
 * nothing has to follow it. One that is gone is let go of the next time a
 * drawing's pin changes: one deleted and brought back keeps its pin.
 */
const drawingsKey = (connectionId: string): string => sourceKey('pinnedDrawings', connectionId);

const stored = z.array(z.string());

const read = (value: string | undefined): string[] => readJson(value, stored) ?? [];

const getPinnedDrawings = (
	db: Pick<DrawDatabase, 'prefs'>,
	connectionId: string
): PromiseExtended<string[]> =>
	db.prefs.get(drawingsKey(connectionId)).then((row) => read(row?.value));

/** Pin or unpin a drawing, letting go of any pinned drawing there is no row for. */
export const setDrawingPinned = (
	db: DrawDatabase,
	connectionId: string,
	id: string,
	pinned: boolean
): Promise<void> =>
	db.transaction('rw', db.prefs, db.drawings, async () => {
		const others = (await getPinnedDrawings(db, connectionId)).filter((each) => each !== id);
		const rows = await db.drawings.bulkGet(
			others.map((each): DrawingKey => [connectionId, each])
		);
		const kept = others.filter((_, at) => rows[at] !== undefined);
		await db.prefs.put({
			key: drawingsKey(connectionId),
			value: JSON.stringify([...kept, ...(pinned ? [id] : [])].slice(-PINS_KEPT)),
		});
	});

/** What a source has pinned, as the library shows it. */
export interface Pins {
	/** Folders pinned to the top. */
	readonly folders: ReadonlySet<string>;
	/** Folders pinned to the bottom. */
	readonly bottomFolders: ReadonlySet<string>;
	/** Drawings, by id. */
	readonly drawings: ReadonlySet<string>;
}

export const getPins = (db: Pick<DrawDatabase, 'prefs'>, connectionId: string): Promise<Pins> =>
	Promise.all([
		folders.top.get(db, connectionId),
		folders.bottom.get(db, connectionId),
		getPinnedDrawings(db, connectionId),
	]).then(([top, bottom, ids]) => ({
		folders: new Set(top),
		bottomFolders: new Set(bottom),
		drawings: new Set(ids),
	}));
