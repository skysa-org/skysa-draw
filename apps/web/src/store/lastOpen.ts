import { normalizePath, parentPath, ROOT } from '@skysa/draw-core';
import { z } from 'zod';

import { activeConnectionId, type DrawDatabase } from './db.js';
import { getDrawing } from './drawings.js';
import { foldersOf } from './folders.js';
import { isLive } from './rowStates.js';

/**
 * Where the user was, per source, on this device: the folder open last and the
 * drawing open last (if any). Reopening the app with no URL query resumes where
 * the user left off, gracefully falling back to the library if the remembered
 * drawing or folder has since been deleted (modeled on skysa-notes'
 * `store/lastOpen.ts`).
 */

interface LastOpen {
	/** The folder open last, as a path (`ROOT` for All drawings). */
	readonly folder?: string;
	/** The drawing open last, or absent when the user left on the library. */
	readonly drawingId?: string;
}

const NOTHING: LastOpen = {};

const stored = z.object({
	folder: z.string().optional(),
	drawingId: z.string().optional(),
});

const keyFor = (connectionId: string): string => `lastOpen:${connectionId}`;

const read = (value: string | undefined): LastOpen => {
	if (value === undefined) return NOTHING;
	try {
		const parsed = stored.safeParse(JSON.parse(value));
		if (!parsed.success) return NOTHING;
		const { folder, drawingId } = parsed.data;
		return {
			...(folder === undefined ? {} : { folder: normalizePath(folder) }),
			...(drawingId === undefined ? {} : { drawingId }),
		};
	} catch {
		return NOTHING;
	}
};

export const getLastOpen = async (db: DrawDatabase, connectionId?: string): Promise<LastOpen> => {
	const source = connectionId ?? (await activeConnectionId(db));
	return read((await db.prefs.get(keyFor(source)))?.value);
};

/**
 * Remember `folder` and optionally `drawingId` as the last open place in the
 * active (or named) source. Pass `drawingId: undefined` when the user returns
 * to the library so reopening stays in the library folder rather than reopening
 * the closed drawing.
 */
export const rememberOpen = async (
	db: DrawDatabase,
	folder: string,
	drawingId?: string,
	connectionId?: string
): Promise<void> => {
	const normalized = normalizePath(folder);
	await db.transaction('rw', [db.prefs, db.syncState], async () => {
		const source = connectionId ?? (await activeConnectionId(db));
		const key = keyFor(source);
		const row = await db.prefs.get(key);
		const after: LastOpen = {
			folder: normalized,
			...(drawingId === undefined ? {} : { drawingId }),
		};
		const value = JSON.stringify(after);
		if (value === row?.value) return;
		await db.prefs.put({ key, value });
	});
};

/**
 * Resolve what to open on startup from the remembered `lastOpen` for the active
 * source, verifying that the drawing or folder still exists and falling back
 * gracefully to the library root if deleted.
 */
export const resolveLastOpen = async (
	db: DrawDatabase,
	connectionId?: string
): Promise<Readonly<{ folder: string; drawingId?: string }>> => {
	const source = connectionId ?? (await activeConnectionId(db));
	const remembered = await getLastOpen(db, source);

	if (remembered.drawingId !== undefined) {
		const row = await getDrawing(db, remembered.drawingId, { connectionId: source });
		if (row !== undefined && isLive(row)) {
			return { folder: parentPath(row.path), drawingId: row.id };
		}
	}

	if (remembered.folder !== undefined && remembered.folder !== ROOT) {
		const folders = await foldersOf(db, source);
		if (folders.some((folder) => folder.path === remembered.folder)) {
			return { folder: remembered.folder };
		}
	}

	return { folder: ROOT };
};
