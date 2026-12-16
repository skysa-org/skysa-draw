import { conflictPath, withDrawingId } from '@skysa/draw-core';
import { basename, joinPath, parentPath, ROOT } from '@skysa/storage';

import { type SameDirectory, sameDirectoryIn } from './caseRule.js';
import {
	type DrawDatabase,
	drawingKey,
	type DrawingRecord,
	type FolderRecord,
	LOCAL_CONNECTION_ID,
} from './db.js';
import { deletedHere } from './deletedHere.js';
import { digestText } from './digest.js';
import { type DigestedDrawing, placeDrawing } from './drawings.js';
import { type DeletedFolder, ensureFolder, storedSpelling } from './folders.js';
import { movedRows } from './movedRows.js';
import { foldPath, freePath } from './naming.js';
import { queueMkdir, queueMove, queueRestore, queueWrite } from './queue.js';
import { rowsOf } from './rows.js';
import { isLive, isTombstone } from './rowStates.js';
import { writerTables } from './scopes.js';

/**
 * Taking a delete back, from the notice that offers it for a few seconds
 * (docs/ARCHITECTURE.md §7, "Folders"; skysa-notes' `undeleteNote`, at
 * 2e8d6a3528b203d7825576c53fbf1d581af22325). There is no trash: a deleted
 * drawing is a tombstone until its delete is sent, and gone from the device
 * after, so the notice holds the drawing as it was deleted and is the only way
 * back. Each undo is one transaction.
 */

/** The source a drawing was deleted from has gone from the device since. */
export class SourceGoneError extends Error {
	override readonly name = 'SourceGoneError';

	constructor(readonly connectionId: string) {
		super(`The source ${connectionId} is no longer on this device`);
	}
}

/** Every step in order, each after the one before, inside the caller's transaction. */
const inTurn = <T>(items: readonly T[], step: (item: T) => Promise<unknown>) =>
	items.reduce<Promise<void>>(async (pending, item) => {
		await pending;
		await step(item);
	}, Promise.resolve());

/**
 * The row a deleted drawing has now: under its own key, or where a move of
 * its source took it (`movedRows`), live or a tombstone; none once the delete
 * has been sent and the tombstone purged.
 */
const rowNow = async (
	db: DrawDatabase,
	deleted: DrawingRecord
): Promise<DrawingRecord | undefined> => {
	const forwarded = movedRows.whereNow(deleted);
	return (
		(forwarded === undefined ? undefined : await db.drawings.get(forwarded)) ??
		db.drawings.get(drawingKey(deleted))
	);
};

/**
 * Whatever has taken a restored drawing's path since moves to a free name
 * beside it, its folder compared as the provider compares (`sameDirectoryIn`)
 * and its filename folded, as the library compares names: a deleted
 * drawing's name is free at once, so deleting `plan.svg`, making a new drawing
 * and undoing is all it takes, and two live drawings at one path are one file
 * on the remote. The restored one keeps the path, since the remote still has
 * its file there. Each name chosen is taken before the next is chosen, so two
 * case twins in the way, which only Drive tells apart, get one each.
 */
const makeRoomFor = async (
	db: DrawDatabase,
	restored: DrawingRecord,
	same: SameDirectory
): Promise<void> => {
	const rows = await rowsOf(db.drawings, restored.connectionId).toArray();
	const inTheWay = rows.filter(
		(row) =>
			row.id !== restored.id &&
			isLive(row) &&
			same(parentPath(row.path), parentPath(restored.path)) &&
			foldPath(basename(row.path)) === foldPath(basename(restored.path))
	);
	await inTheWay.reduce<Promise<readonly string[]>>(
		async (pending, row) => {
			const taken = await pending;
			const moved = { ...row, path: freePath(row.path, taken) };
			await db.drawings.put(moved);
			await queueMove(db, moved, row.path);
			return [...taken, moved.path];
		},
		Promise.resolve(rows.filter(isLive).map((row) => row.path))
	);
};

/** A drawing back, and whether this undo is what brought it back. */
type Back = Readonly<{ row: DrawingRecord; broughtBack: boolean }>;

/**
 * The drawing back, inside the caller's transaction. A tombstone is restored,
 * which withdraws a delete still queued and owes the remote a write either way.
 * Once it has gone the drawing is made again from `deleted`: the same id, cut
 * loose from the file that was removed, dirty, a write queued, at its path or
 * a free one beside it, in the source it was deleted from. Never into another
 * source: one that has gone from the device meanwhile is refused.
 */
const bringBack = async (db: DrawDatabase, deleted: DrawingRecord, at: number): Promise<Back> => {
	deletedHere.delete(deleted);
	const row = await rowNow(db, deleted);
	// Back already, by an undo pressed before this one: nothing more to do,
	// and no second copy of the edit to keep (`keepBeside`).
	if (row !== undefined && isLive(row)) return { row, broughtBack: false };
	if (row !== undefined && isTombstone(row)) {
		// Into its folder as the source spells it now: one made again meanwhile
		// as `work` is the folder a tombstone of `Work` goes into, or the two
		// would be twins a provider cannot tell apart. Moved there where the
		// remote has its file under the old spelling. On Drive, which tells
		// them apart, `work` beside `Work` is a folder of its own, not this one.
		const same = await sameDirectoryIn(db, row.connectionId);
		const folder = await storedSpelling(db, row.connectionId, parentPath(row.path), same);
		const restored: DrawingRecord = {
			...row,
			path: joinPath(folder, basename(row.path)),
			deletedLocally: 0,
			dirty: 1,
			updatedAt: at,
		};
		await db.drawings.put(restored);
		await queueMove(db, restored, row.path);
		await queueRestore(db, restored);
		await makeRoomFor(db, restored, same);
		return { row: restored, broughtBack: true };
	}
	const source = deleted.connectionId;
	if (source !== LOCAL_CONNECTION_ID && (await db.syncState.get(source)) === undefined) {
		throw new SourceGoneError(source);
	}
	const same = await sameDirectoryIn(db, source);
	const folder = await storedSpelling(db, source, parentPath(deleted.path), same);
	// Only the drawings in that folder, as the provider tells folders apart:
	// on Drive a twin `work` holding `plan.svg` does not take `Work`'s.
	const taken = (await rowsOf(db.drawings, source).toArray())
		.filter((each) => isLive(each) && same(parentPath(each.path), folder))
		.map((each) => each.path);
	const {
		remoteId: _remoteId,
		remoteVersion: _remoteVersion,
		syncedHash: _syncedHash,
		...kept
	} = deleted;
	const made: DrawingRecord = {
		...kept,
		path: freePath(joinPath(folder, basename(deleted.path)), taken),
		dirty: 1,
		deletedLocally: 0,
		updatedAt: at,
	};
	if (folder !== ROOT) await ensureFolder(db, folder, { connectionId: source });
	await db.drawings.put(made);
	await queueWrite(db, made);
	return { row: made, broughtBack: true };
};

/**
 * The text the drawing was deleted holding, beside the restored drawing as a
 * conflict copy, where a pull put other text into its tombstone meanwhile and
 * that text was the user's edit, never sent. The restored drawing is what the
 * remote has; the copy is what only this device had. In the transaction that
 * brings the drawing back, and only by the undo that did: a second press of
 * Undo finds the drawing back and makes no second copy, and a copy that cannot
 * be made leaves the drawing as deleted as it was.
 */
const keepBeside = async (
	db: DrawDatabase,
	{ row: restored, broughtBack }: Back,
	deleted: DrawingRecord,
	copy: DigestedDrawing | undefined,
	now: () => number
): Promise<void> => {
	if (copy === undefined || !broughtBack || restored.contentHash === deleted.contentHash) return;
	const at = new Date(now());
	await placeDrawing(db, copy, {
		folderPath: parentPath(restored.path),
		connectionId: restored.connectionId,
		filename: (taken) => basename(conflictPath(restored.path, at, taken)),
		now,
	});
};

/**
 * The copy `keepBeside` would keep, hashed ahead of the transaction, under an
 * id of its own: only of a drawing deleted holding an edit never sent.
 */
const copyOf = async (deleted: DrawingRecord): Promise<DigestedDrawing | undefined> => {
	if (deleted.dirty === 0) return undefined;
	const id = crypto.randomUUID();
	const { text, hash } = await digestText(withDrawingId(deleted.text, id), id);
	return { id, title: deleted.title, text, hash };
};

/**
 * Undo a drawing's delete. `deleted` is the drawing as it was when the user
 * deleted it. Answers the drawing back. If the undo fails nothing has changed,
 * and the drawing is as deleted as it was.
 */
export const undeleteDrawing = async (
	db: DrawDatabase,
	deleted: DrawingRecord,
	{ now = Date.now }: { now?: () => number } = {}
): Promise<DrawingRecord> => {
	const copy = await copyOf(deleted);
	const restored = await db
		.transaction('rw', writerTables(db), async () => {
			const back = await bringBack(db, deleted, now());
			await keepBeside(db, back, deleted, copy, now);
			return back.row;
		})
		.catch(async (error: unknown) => {
			await deletedHere.add(db, deleted);
			throw error;
		});
	return restored;
};

/**
 * Undo a folder's delete: its folders made again, each owed a `mkdir`, which
 * withdraws an `rmdir` still queued for it, and every drawing it deleted
 * brought back as `undeleteDrawing` brings one back. A folder made again
 * meanwhile at one of the paths is the one they go into, compared as the
 * provider compares (`sameDirectoryIn`): however it is cased where the provider
 * folds, and only as it is spelled on Drive, where `work` beside `Work` is a
 * directory of its own. Answers the drawings back.
 */
export const undeleteFolder = async (
	db: DrawDatabase,
	deleted: DeletedFolder,
	{ now = Date.now }: { now?: () => number } = {}
): Promise<DrawingRecord[]> => {
	const at = now();
	const copies = await Promise.all(deleted.drawings.map(copyOf));
	const restored = await db
		.transaction('rw', writerTables(db), async () => {
			const source = deleted.connectionId;
			if (source !== LOCAL_CONNECTION_ID && (await db.syncState.get(source)) === undefined) {
				throw new SourceGoneError(source);
			}
			const same = await sameDirectoryIn(db, source);
			const there = (await rowsOf(db.folders, source).toArray()).map((folder) => folder.path);
			const missing = deleted.folders.filter(
				(folder) => !there.some((path) => same(path, folder.path))
			);
			const rows = missing.map(({ remoteId: _remoteId, ...folder }): FolderRecord => ({
				...folder,
			}));
			if (rows.length > 0) await db.folders.bulkPut(rows);
			await inTurn(rows, (folder) => queueMkdir(db, source, folder.path));
			return deleted.drawings.reduce<Promise<readonly DrawingRecord[]>>(
				async (sofar, drawing, index) => {
					const done = await sofar;
					const back = await bringBack(db, drawing, at);
					await keepBeside(db, back, drawing, copies[index], now);
					return [...done, back.row];
				},
				Promise.resolve([])
			);
		})
		.catch(async (error: unknown) => {
			await inTurn(deleted.drawings, (drawing) => deletedHere.add(db, drawing));
			throw error;
		});
	return [...restored];
};
