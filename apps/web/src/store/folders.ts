import { sanitizeFolderName } from '@skysa/draw-core';
import {
	basename,
	isWithin,
	joinPath,
	normalizePath,
	parentPath,
	rebasePath,
	ROOT,
} from '@skysa/storage';
import type { PromiseExtended } from 'dexie';

import { folded, type SameDirectory, sameDirectoryIn } from './caseRule.js';
import {
	activeConnectionId,
	type ConnectionScope,
	type DrawDatabase,
	type DrawingRecord,
	type FileRecord,
	type FolderRecord,
} from './db.js';
import { deletedHere } from './deletedHere.js';
import { foldPath, freePath, pathDepth } from './naming.js';
import { forgetOpenFolders, moveOpenFolders } from './openFolders.js';
import { forgetFolderPins, moveFolderPins } from './pins.js';
import {
	queueDelete,
	queueMkdir,
	queueMove,
	queueMoveFile,
	queueRmdir,
	withdrawMkdirs,
} from './queue.js';
import { rowsOf } from './rows.js';
import { isLive, isTombstone } from './rowStates.js';
import { writerTables } from './scopes.js';

/**
 * Folders are the provider's folders: a path, made on the provider at the next
 * push, with the drawings in it under its path (docs/ARCHITECTURE.md §3). The
 * root itself is never stored as a row — it is the empty path. Ported from
 * skysa-notes' `store/folders.ts` at 2e8d6a3528b203d7825576c53fbf1d581af22325
 * (docs/decisions/0007-folders.md), its notebooks this app's folders.
 */

/** Every ancestor of a path, outermost first, excluding the root. */
const ancestorsOf = (path: string): string[] =>
	normalizePath(path)
		.split('/')
		.filter((segment) => segment !== '')
		.reduce<string[]>(
			(paths, segment) => [...paths, joinPath(paths.at(-1) ?? '', segment)],
			[]
		);

/**
 * Every path that is a folder as far as the sidebar is concerned: the folder
 * rows, plus the folder part of every live drawing's path. A drawing pulled
 * from a provider can arrive without a row of its own, so a question about "is
 * there already a folder here" that reads only the rows gets the wrong answer
 * for exactly the folders the app did not create itself. A tombstone draws no
 * folder: counted, it would keep its folder's name reserved until the delete
 * reaches the remote.
 */
export const folderPaths = (db: DrawDatabase, connectionId: string): PromiseExtended<string[]> =>
	// Dexie's own promises, which it follows through a transaction however
	// deep the caller is (`queue.ts` says why).
	rowsOf(db.folders, connectionId)
		.toArray()
		.then((folders) =>
			rowsOf(db.drawings, connectionId)
				.toArray()
				.then((drawings) => {
					const implied = drawings
						.filter(isLive)
						.flatMap((drawing) => ancestorsOf(parentPath(drawing.path)));
					return [...new Set([...folders.map((folder) => folder.path), ...implied])];
				})
		);

/**
 * The spelling `existing` already uses for `path`, or `path` unchanged when it
 * names nothing yet. So a caller that asks for `work` when the store holds
 * `Work` gets `Work`, and nothing downstream has to fold to stay consistent
 * with a check that already did. As it is spelled first, where it is there:
 * Drive can hold `Work` and `work` both, made elsewhere, and each is its own.
 */
const spellingOf = (
	path: string,
	existing: readonly string[],
	same: SameDirectory = folded
): string => (existing.includes(path) ? path : (existing.find((each) => same(each, path)) ?? path));

/**
 * `path` as the source already spells it, folder by folder, where it has such
 * a folder: so a drawing moved into `work` where the store holds `Work` lands
 * in `Work`, not in a second row beside it. Inside the caller's transaction.
 * Folded unless `same` says otherwise: an undo, which puts back what was
 * there, compares as the provider does (`sameDirectoryIn`), so that on Drive
 * a folder's twin in another case is not taken for it.
 */
export const storedSpelling = (
	db: DrawDatabase,
	connectionId: string,
	path: string,
	same: SameDirectory = folded
): PromiseExtended<string> =>
	folderPaths(db, connectionId).then((existing) =>
		ancestorsOf(path).reduce(
			(spelled, each) => spellingOf(joinPath(spelled, basename(each)), existing, same),
			ROOT
		)
	);

/** A folder's row, as every writer makes one. */
export const folderRow = (connectionId: string, path: string, createdAt: number): FolderRecord => ({
	id: crypto.randomUUID(),
	connectionId,
	path,
	name: basename(path),
	createdAt,
});

/**
 * Create a folder and any missing parents, rows only: the write of a drawing
 * in it makes it on the provider, and `createFolder` queues a `mkdir` for an
 * empty one. Idempotent. Inside the caller's transaction.
 */
export const ensureFolder = async (
	db: DrawDatabase,
	path: string,
	{ connectionId, now = Date.now }: { connectionId: string; now?: () => number }
): Promise<FolderRecord[]> => {
	const existing = new Set(
		(await rowsOf(db.folders, connectionId).toArray()).map((folder) => folder.path)
	);
	const at = now();
	const created = ancestorsOf(path)
		.filter((folderPath) => !existing.has(folderPath))
		.map((folderPath) => folderRow(connectionId, folderPath, at));
	if (created.length > 0) await db.folders.bulkPut(created);
	return created;
};

/** Every folder of a connection, the one showing where none is named, by path. */
export const foldersOf = async (
	db: DrawDatabase,
	connectionId?: string
): Promise<FolderRecord[]> => {
	const source = connectionId ?? (await activeConnectionId(db));
	return [...(await rowsOf(db.folders, source).toArray())].sort((a, b) =>
		a.path.localeCompare(b.path)
	);
};

/**
 * A folder named as the user typed, less what would break a path
 * (`sanitizeFolderName`). A name already in the parent, however it is cased, is
 * refused, and answered as `undefined`: two folders a provider cannot tell
 * apart are one folder to it. The check and the create are one step, and a
 * `mkdir` is queued for each folder made, outermost first.
 */
export const createFolder = async (
	db: DrawDatabase,
	name: string,
	{
		parentPath: parent = ROOT,
		connectionId,
		unnamed,
		now = Date.now,
	}: { parentPath?: string; connectionId?: string; unnamed?: string; now?: () => number } = {}
): Promise<FolderRecord | undefined> => {
	const cleaned = sanitizeFolderName(name, unnamed);
	return db.transaction('rw', writerTables(db), async () => {
		const source = connectionId ?? (await activeConnectionId(db));
		// Every folder the sidebar shows, which is not the same as every folder
		// row: a drawing can arrive from a sync with no row for its folder.
		const existing = await folderPaths(db, source);
		// And the spelling the store already uses for the parent: handed `work`
		// where the store holds `Work`, the folded check passes `work/Meetings`
		// and the row `work` would be written beside `Work`.
		const path = joinPath(spellingOf(parent, existing), cleaned);
		const wanted = foldPath(path);
		if (existing.some((folder) => foldPath(folder) === wanted)) return undefined;
		const made = await ensureFolder(db, path, { connectionId: source, now });
		await made.reduce<Promise<void>>(async (pending, folder) => {
			await pending;
			await queueMkdir(db, source, folder.path);
		}, Promise.resolve());
		return db.folders.get([source, path]);
	});
};

/**
 * A folder of that name is already there. Typed rather than a bare `Error`, so
 * the sidebar can say so in the user's words.
 */
export class FolderExistsError extends Error {
	override readonly name = 'FolderExistsError';

	constructor(
		readonly path: string,
		/** The name as the user typed it, after sanitizing. */
		readonly folderName: string
	) {
		super(`Folder already exists: ${path}`);
	}
}

/** Every step in order, each after the one before, inside the caller's transaction. */
const inTurn = <T>(items: readonly T[], step: (item: T, at: number) => Promise<unknown>) =>
	items.reduce<Promise<void>>(async (pending, item, at) => {
		await pending;
		await step(item, at);
	}, Promise.resolve());

/**
 * Rename or move a folder, rewriting the path of every folder, drawing and
 * file beneath it, each queued as a move of its own, and an `rmdir` behind
 * them for every directory left (docs/ARCHITECTURE.md §7, "What the app does
 * to drawings"). A drawing keeps its pending edits and its dirty flag: the move
 * is metadata only and does not conflict with a change to the contents.
 * skysa-notes' `moveFolder`, whose comments say why each step is where it is.
 *
 * Refused with `FolderExistsError` where the destination, however it is
 * cased, is a folder or holds a file already: merging two folders is not what
 * anyone meant by a rename, and it cannot be undone.
 */
export const moveFolder = async (
	db: DrawDatabase,
	from: string,
	to: string,
	options: ConnectionScope = {}
): Promise<void> => {
	const source = normalizePath(from);
	const target = normalizePath(to);
	if (source === ROOT || target === ROOT) throw new Error('The root folder cannot be moved');
	if (source === target) return;
	if (isWithin(target, source)) throw new Error('A folder cannot be moved inside itself');

	await db.transaction('rw', writerTables(db), async () => {
		const connectionId = options.connectionId ?? (await activeConnectionId(db));
		const [folders, drawings, files] = await Promise.all([
			rowsOf(db.folders, connectionId).toArray(),
			rowsOf(db.drawings, connectionId).toArray(),
			rowsOf(db.files, connectionId).toArray(),
		]);
		const moving = folders.filter((folder) => isWithin(folder.path, source));
		const inside = drawings.filter((drawing) => isWithin(drawing.path, source));
		const carried = files.filter((file) => isWithin(file.path, source));
		if (moving.length === 0 && inside.length === 0 && carried.length === 0) return;

		// A folder or a file already at the destination, or under it, folded.
		// Live drawings under it are not in the way: one at a name taken gives
		// way, below.
		const occupying = [...folders, ...files].filter(
			(each) =>
				isWithin(foldPath(each.path), foldPath(target)) && !isWithin(each.path, source)
		);
		if (occupying.length > 0) throw new FolderExistsError(target, basename(target));

		const leaving = [...moving].sort((a, b) => pathDepth(a.path) - pathDepth(b.path));
		await db.folders.bulkDelete(moving.map((folder) => [folder.connectionId, folder.path]));
		const made = await ensureFolder(db, target, { connectionId });
		// Without their `remoteId`: the folder that id names is still at the old
		// path until the queued moves run, and a full scan meanwhile would read
		// the id at the old path as a remote rename and put the folder back.
		const moved = moving.map(({ remoteId: _remoteId, ...folder }): FolderRecord => {
			const path = rebasePath(folder.path, source, target);
			return { ...folder, path, name: basename(path) };
		});
		if (moved.length > 0) await db.folders.bulkPut(moved);
		// Every folder at its new path, outermost first, so the empty ones exist
		// on the remote too.
		const paths = [...new Set([...made, ...moved].map((folder) => folder.path))].sort(
			(a, b) => pathDepth(a) - pathDepth(b)
		);
		await inTurn(paths, (path) => queueMkdir(db, connectionId, path));

		// Tombstones first, keeping whatever path they land on, since a delete
		// aimed elsewhere would delete another file; then each live drawing at
		// its path, or a free one beside it where something holds that already.
		const outside = drawings.filter((drawing) => !isWithin(drawing.path, source));
		const buried = inside
			.filter(isTombstone)
			.map((drawing) => ({ ...drawing, path: rebasePath(drawing.path, source, target) }));
		const relocated = inside
			.filter(isLive)
			.reduce<Readonly<{ taken: readonly string[]; rows: readonly DrawingRecord[] }>>(
				(done, drawing) => {
					const path = freePath(rebasePath(drawing.path, source, target), done.taken);
					return {
						taken: [...done.taken, path],
						rows: [...done.rows, { ...drawing, path }],
					};
				},
				{ taken: [...outside, ...buried].map((drawing) => drawing.path), rows: buried }
			).rows;

		// The files beside the drawings go with them under the names they have,
		// ahead of the drawings and of the `rmdir`s.
		const rebased = carried.map((file): FileRecord => ({
			...file,
			path: rebasePath(file.path, source, target),
		}));
		if (rebased.length > 0) await db.files.bulkPut(rebased);
		await inTurn(rebased, (file, at) =>
			queueMoveFile(db, file, carried[at]?.path ?? file.path)
		);

		if (relocated.length > 0) await db.drawings.bulkPut(relocated);
		const was = new Map(inside.map((drawing) => [drawing.id, drawing.path]));
		await inTurn(relocated, (drawing) =>
			queueMove(db, drawing, was.get(drawing.id) ?? drawing.path)
		);

		await withdrawMkdirs(db, connectionId, source);
		// Open and pinned where they are now, on this device (`store/folderPaths.ts`).
		await moveOpenFolders(db, connectionId, source, target);
		await moveFolderPins(db, connectionId, source, target);

		// Last, so the drawings are out of them before the engine looks, and
		// every directory left, outermost first: one queued op per directory is
		// what lets a pull before the push see that the user left it. Never one
		// a folder lands on, as the provider compares names (`store/caseRule.ts`):
		// renamed `Work` to `work`, the directory on Dropbox and OneDrive is the
		// folder itself, and with nothing in it the engine would remove it on
		// every device; on Drive `work` is a directory of its own, and `Work`,
		// left, would come back with the next pull.
		const same = await sameDirectoryIn(db, connectionId);
		await inTurn(
			leaving.filter((folder) => !paths.some((path) => same(path, folder.path))),
			(folder) => queueRmdir(db, connectionId, folder.path, folder.remoteId)
		);
	});
};

/**
 * A folder given a new name, in its parent, as `sanitizeFolderName` cleans it;
 * the path it has now, which the caller cannot work out for itself. `unnamed`
 * is what a name with nothing usable in it becomes.
 */
export const renameFolder = async (
	db: DrawDatabase,
	path: string,
	name: string,
	{ unnamed, ...options }: ConnectionScope & { unnamed?: string } = {}
): Promise<string> => {
	const to = joinPath(parentPath(path), sanitizeFolderName(name, unnamed));
	await moveFolder(db, path, to, options);
	return to;
};

/** What a folder's delete took, as it was: what its undo puts back. */
export interface DeletedFolder {
	readonly connectionId: string;
	readonly path: string;
	/** The folder rows removed, the folder's own and those inside it. */
	readonly folders: readonly FolderRecord[];
	/** The drawings deleted, as they were before. */
	readonly drawings: readonly DrawingRecord[];
}

/**
 * Delete a folder: every drawing beneath it tombstoned, its delete queued, as
 * `deleteDrawing` does one, and every folder beneath it removed, an `rmdir`
 * queued behind the deletes.
 *
 * Unlike skysa-notes, a file beside the drawings that is not one is kept, and
 * so is every folder that holds one, with its row: the app does not show such
 * a file, so it is not the app's to delete, and a delete here can be undone,
 * which a file's could not (docs/decisions/0007-folders.md). The engine would
 * refuse the `rmdir` of a directory still holding it anyway.
 *
 * Answers what it took, for the undo (`undeleteFolder`).
 */
export const deleteFolder = async (
	db: DrawDatabase,
	path: string,
	{ now = Date.now, ...options }: ConnectionScope & { now?: () => number } = {}
): Promise<DeletedFolder> => {
	const target = normalizePath(path);
	if (target === ROOT) throw new Error('The root folder cannot be deleted');

	return db.transaction('rw', writerTables(db), async () => {
		const connectionId = options.connectionId ?? (await activeConnectionId(db));
		const [folders, drawings, files] = await Promise.all([
			rowsOf(db.folders, connectionId).toArray(),
			rowsOf(db.drawings, connectionId).toArray(),
			rowsOf(db.files, connectionId).toArray(),
		]);
		const holdsFile = (folder: string) => files.some((file) => isWithin(file.path, folder));
		const leaving = folders
			.filter((folder) => isWithin(folder.path, target) && !holdsFile(folder.path))
			.sort((a, b) => pathDepth(a.path) - pathDepth(b.path));
		await db.folders.bulkDelete(leaving.map((folder) => [folder.connectionId, folder.path]));

		const live = drawings.filter(
			(drawing) => isWithin(drawing.path, target) && isLive(drawing)
		);
		const at = now();
		const tombstoned = live.map((drawing): DrawingRecord => ({
			...drawing,
			deletedLocally: 1,
			dirty: 1,
			updatedAt: at,
		}));
		if (tombstoned.length > 0) await db.drawings.bulkPut(tombstoned);
		await inTurn(tombstoned, async (drawing) => {
			await deletedHere.add(db, drawing);
			await queueDelete(db, drawing);
		});

		await inTurn(leaving, (folder) => withdrawMkdirs(db, connectionId, folder.path));
		// Neither open nor pinned, so one made later at the path starts as a new
		// one does; a folder kept for a file in it keeps both.
		await inTurn(leaving, (folder) =>
			forgetOpenFolders(db, connectionId, folder.path).then(() =>
				forgetFolderPins(db, connectionId, folder.path)
			)
		);
		// Behind the deletes, which are what empty the directories. The engine
		// refuses to remove one that still holds a file, so a drawing another
		// device wrote into the folder meanwhile keeps it.
		await inTurn(leaving, (folder) =>
			queueRmdir(db, connectionId, folder.path, folder.remoteId)
		);
		return { connectionId, path: target, folders: leaving, drawings: live };
	});
};
