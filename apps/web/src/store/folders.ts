import {
	basename,
	isWithin,
	joinPath,
	normalizePath,
	parentPath,
	rebasePath,
	ROOT,
	sanitizeFolderName,
} from '@skysa/draw-core';

import {
	activeConnectionId,
	type ConnectionScope,
	type DrawDatabase,
	type DrawingRecord,
	type FileKey,
	type FileRecord,
	type FolderRecord,
} from './db.js';
import { deletedHere } from './deletedHere.js';
import { foldPath, freePath, pathDepth } from './naming.js';
import {
	queueDelete,
	queueDeleteFile,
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
 * skysa-notes' `store/folders.ts` with what the app uses so far; its moves and
 * deletes come with the screens that ask for them.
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
const folderPaths = async (db: DrawDatabase, connectionId: string): Promise<string[]> => {
	const [folders, drawings] = await Promise.all([
		rowsOf(db.folders, connectionId).toArray(),
		rowsOf(db.drawings, connectionId).toArray(),
	]);
	const implied = drawings
		.filter(isLive)
		.flatMap((drawing) => ancestorsOf(parentPath(drawing.path)));
	return [...new Set([...folders.map((folder) => folder.path), ...implied])];
};

/**
 * The spelling `existing` already uses for `path`, or `path` unchanged when it
 * names nothing yet. So a caller that asks for `work` when the store holds
 * `Work` gets `Work`, and nothing downstream has to fold to stay consistent
 * with a check that already did.
 */
const spellingOf = (path: string, existing: readonly string[]): string => {
	const wanted = foldPath(path);
	return existing.find((each) => foldPath(each) === wanted) ?? path;
};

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
 * Rename or move a folder, rewriting the path of every folder, drawing, and
 * file beneath it. Returns `true` when moved (or unchanged) and `false` when
 * another folder or file already occupies the destination.
 */
export const moveFolder = async (
	db: DrawDatabase,
	from: string,
	to: string,
	options: ConnectionScope & { now?: () => number } = {}
): Promise<boolean> => {
	const { now = Date.now, ...scope } = options;
	const source = normalizePath(from);
	const target = normalizePath(to);
	if (source === ROOT || target === ROOT) throw new Error('The root folder cannot be moved');
	if (source === target) return true;
	if (isWithin(target, source)) throw new Error('A folder cannot be moved inside itself');

	return db.transaction('rw', writerTables(db), async () => {
		const connectionId = scope.connectionId ?? (await activeConnectionId(db));
		const folders = await rowsOf(db.folders, connectionId).toArray();
		const moving = folders.filter((folder) => isWithin(folder.path, source));
		const drawings = await rowsOf(db.drawings, connectionId).toArray();
		const inside = drawings.filter((drawing) => isWithin(drawing.path, source));
		const files = await rowsOf(db.files, connectionId).toArray();
		const carried = files.filter((file) => isWithin(file.path, source));

		if (moving.length === 0 && inside.length === 0 && carried.length === 0) return true;

		const occupying = [...folders, ...files].filter(
			(each) =>
				isWithin(foldPath(each.path), foldPath(target)) && !isWithin(each.path, source)
		);
		if (occupying.length > 0) return false;

		const leaving = [...moving].sort((a, b) => pathDepth(a.path) - pathDepth(b.path));
		await db.folders.bulkDelete(moving.map((folder) => [folder.connectionId, folder.path]));
		const made = await ensureFolder(db, target, { connectionId, now });
		const moved = moving.map(({ remoteId: _remoteId, ...folder }) => {
			const nextPath = rebasePath(folder.path, source, target);
			return { ...folder, path: nextPath, name: basename(nextPath) };
		});
		if (moved.length > 0) await db.folders.bulkPut(moved);

		const paths = [...new Set([...made, ...moved].map((folder) => folder.path))].sort(
			(a, b) => pathDepth(a) - pathDepth(b)
		);
		await paths.reduce<Promise<void>>(async (pending, path) => {
			await pending;
			await queueMkdir(db, connectionId, path);
		}, Promise.resolve());

		const outside = drawings.filter((drawing) => !isWithin(drawing.path, source));
		const buried = inside
			.filter(isTombstone)
			.map((drawing) => ({ ...drawing, path: rebasePath(drawing.path, source, target) }));
		const taken = new Set([...outside, ...buried].map((drawing) => drawing.path));
		const relocated = inside.filter(isLive).reduce<DrawingRecord[]>((done, drawing) => {
			const path = freePath(rebasePath(drawing.path, source, target), taken);
			taken.add(path);
			return [...done, { ...drawing, path }];
		}, buried);

		const rebased = carried.map((file): FileRecord => ({
			...file,
			path: rebasePath(file.path, source, target),
		}));
		if (rebased.length > 0) await db.files.bulkPut(rebased);
		await rebased.reduce<Promise<void>>(async (pending, file, at) => {
			await pending;
			await queueMoveFile(db, file, carried[at]?.path ?? file.path);
		}, Promise.resolve());

		if (relocated.length > 0) await db.drawings.bulkPut(relocated);
		const fromPath = new Map(inside.map((drawing) => [drawing.id, drawing.path]));
		await relocated.reduce<Promise<void>>(async (pending, drawing) => {
			await pending;
			await queueMove(db, drawing, fromPath.get(drawing.id) ?? drawing.path);
		}, Promise.resolve());

		await withdrawMkdirs(db, connectionId, source);
		await leaving.reduce<Promise<void>>(async (pending, folder) => {
			await pending;
			await queueRmdir(db, connectionId, folder.path, folder.remoteId);
		}, Promise.resolve());
		return true;
	});
};

/**
 * Rename a folder in place. Returns the new path, or `undefined` when a
 * sibling folder already uses that name (folded).
 */
export const renameFolder = async (
	db: DrawDatabase,
	path: string,
	name: string,
	options: ConnectionScope & { unnamed?: string; now?: () => number } = {}
): Promise<string | undefined> => {
	const { unnamed, ...rest } = options;
	const to = joinPath(parentPath(path), sanitizeFolderName(name, unnamed));
	const moved = await moveFolder(db, path, to, rest);
	return moved ? to : undefined;
};

/**
 * Delete a folder and tombstone every live drawing beneath it, removing any
 * files beneath it and queueing `rmdir` behind the deletes.
 */
export const deleteFolder = async (
	db: DrawDatabase,
	path: string,
	options: ConnectionScope & { now?: () => number } = {}
): Promise<void> => {
	const { now = Date.now, ...scope } = options;
	const target = normalizePath(path);
	if (target === ROOT) throw new Error('The root folder cannot be deleted');

	await db.transaction('rw', writerTables(db), async () => {
		const connectionId = scope.connectionId ?? (await activeConnectionId(db));
		const folders = await rowsOf(db.folders, connectionId).toArray();
		const leaving = folders
			.filter((folder) => isWithin(folder.path, target))
			.sort((a, b) => pathDepth(a.path) - pathDepth(b.path));
		await db.folders.bulkDelete(leaving.map((folder) => [folder.connectionId, folder.path]));

		const at = now();
		const drawings = await rowsOf(db.drawings, connectionId).toArray();
		const tombstoned = drawings
			.filter((drawing) => isWithin(drawing.path, target) && isLive(drawing))
			.map((drawing) => ({
				...drawing,
				deletedLocally: 1 as const,
				dirty: 1 as const,
				updatedAt: at,
			}));
		if (tombstoned.length > 0) await db.drawings.bulkPut(tombstoned);
		await tombstoned.reduce<Promise<void>>(async (pending, drawing) => {
			await pending;
			await deletedHere.add(db, drawing);
		}, Promise.resolve());
		await tombstoned.reduce<Promise<void>>(async (pending, drawing) => {
			await pending;
			await queueDelete(db, drawing);
		}, Promise.resolve());

		const files = await rowsOf(db.files, connectionId)
			.filter((file) => isWithin(file.path, target))
			.toArray();
		await files.reduce<Promise<void>>(async (pending, file) => {
			await pending;
			await queueDeleteFile(db, file);
		}, Promise.resolve());
		const fileKeys = files.map((file): FileKey => [file.connectionId, file.id]);
		await db.files.bulkDelete(fileKeys);
		await db.fileBytes.bulkDelete(fileKeys);

		await withdrawMkdirs(db, connectionId, target);
		await leaving.reduce<Promise<void>>(async (pending, folder) => {
			await pending;
			await queueRmdir(db, connectionId, folder.path, folder.remoteId);
		}, Promise.resolve());
	});
};
