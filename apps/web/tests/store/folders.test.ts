import { describe, expect, it } from 'vitest';

import type { DrawDatabase, FileRecord } from '../../src/store/db.js';
import {
	createDrawing,
	deleteDrawing,
	getDrawing,
	moveDrawing,
	saveDrawing,
} from '../../src/store/drawings.js';
import {
	createFolder,
	deleteFolder,
	ensureFolder,
	FolderExistsError,
	moveFolder,
	renameFolder,
} from '../../src/store/folders.js';
import { freshDatabase } from '../support/db.js';
import { folderTree, svgOf, updateDrawing } from '../support/drawingRows.js';

/** The queue as `[op, path, targetPath?]`, in order. */
const queued = async (db: DrawDatabase) =>
	(await db.opQueue.orderBy('seq').toArray()).map((op) =>
		op.targetPath === undefined ? [op.op, op.path] : [op.op, op.path, op.targetPath]
	);

/** A drawing as if it had been pushed: bound to a remote file, and clean. */
const pushed = async (db: DrawDatabase, id: string, remoteId = `r-${id}`) => {
	await updateDrawing(db, id, { remoteId, dirty: 0 });
	await db.opQueue.clear();
};

/** A folder as if the remote had it. */
const bound = async (db: DrawDatabase, path: string) => {
	const [row] = await db.folders.where('path').equals(path).toArray();
	if (row !== undefined) await db.folders.put({ ...row, remoteId: `dir-${path}` });
};

const aFile = (path: string, remoteId?: string): FileRecord => ({
	connectionId: 'local',
	id: crypto.randomUUID(),
	path,
	size: 3,
	...(remoteId === undefined ? {} : { remoteId }),
});

describe('moveFolder', () => {
	it('rewrites the paths of the folders and drawings inside, each a move of its own', async () => {
		const db = freshDatabase();
		await ensureFolder(db, 'Work/Meetings', { connectionId: 'local' });
		const standup = await createDrawing(db, { title: 'Standup', folderPath: 'Work/Meetings' });
		const plan = await createDrawing(db, { title: 'Plan', folderPath: 'Work' });
		await pushed(db, standup.id);
		await updateDrawing(db, plan.id, { remoteId: 'r-plan', dirty: 0 });
		await bound(db, 'Work');
		await bound(db, 'Work/Meetings');

		await moveFolder(db, 'Work', 'Archive/Work');

		expect(await folderTree(db)).toEqual(['Archive', 'Archive/Work', 'Archive/Work/Meetings']);
		expect((await getDrawing(db, standup.id))?.path).toBe('Archive/Work/Meetings/standup.svg');
		expect((await getDrawing(db, plan.id))?.path).toBe('Archive/Work/plan.svg');
		const ops = await queued(db);
		expect(ops.slice(0, 3)).toEqual([
			['mkdir', 'Archive'],
			['mkdir', 'Archive/Work'],
			['mkdir', 'Archive/Work/Meetings'],
		]);
		// The drawings in the order the rows come, which is by id.
		expect(ops.slice(3, 5)).toEqual(
			expect.arrayContaining([
				['move', 'Work/Meetings/standup.svg', 'Archive/Work/Meetings/standup.svg'],
				['move', 'Work/plan.svg', 'Archive/Work/plan.svg'],
			])
		);
		expect(ops.slice(5)).toEqual([
			['rmdir', 'Work'],
			['rmdir', 'Work/Meetings'],
		]);
		// Without the id the remote's folder has at the old path, until the moves land.
		expect((await db.folders.toArray()).every((folder) => folder.remoteId === undefined)).toBe(
			true
		);
	});

	it('leaves the contents and the dirty flag as they were: a move is metadata', async () => {
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Note', folderPath: 'Work' });
		await pushed(db, made.id);
		const clean = await createDrawing(db, { title: 'Clean', folderPath: 'Work' });
		await updateDrawing(db, clean.id, { dirty: 0 });
		await saveDrawing(db, made.id, svgOf('edited'));

		await moveFolder(db, 'Work', 'Done');

		const moved = await getDrawing(db, made.id);
		expect(moved?.dirty).toBe(1);
		expect(moved?.text).toContain('edited');
		expect((await getDrawing(db, clean.id))?.dirty).toBe(0);
	});

	it('refuses the root, a folder into itself, and a name another folder folds onto', async () => {
		const db = freshDatabase();
		await createFolder(db, 'Work');
		await createFolder(db, 'Archive');

		await expect(moveFolder(db, '', 'x')).rejects.toThrow(/root folder/);
		await expect(moveFolder(db, 'Work', 'Work/Inner')).rejects.toThrow(/inside itself/);
		await expect(moveFolder(db, 'Work', 'archive')).rejects.toThrow(FolderExistsError);
		expect(await folderTree(db)).toEqual(['Archive', 'Work']);
	});

	it('does nothing for a folder that is not there, or to where it is', async () => {
		const db = freshDatabase();
		await createFolder(db, 'Work');
		const before = await queued(db);

		await moveFolder(db, 'Gone', 'Elsewhere');
		await moveFolder(db, 'Work', 'Work');

		expect(await folderTree(db)).toEqual(['Work']);
		expect(await queued(db)).toEqual(before);
	});

	it('gives a drawing a free name beside one already where it lands', async () => {
		const db = freshDatabase();
		const there = await createDrawing(db, { title: 'Plan', folderPath: 'Archive/Work' });
		await db.folders.clear();
		const moving = await createDrawing(db, { title: 'Plan', folderPath: 'Work' });

		await moveFolder(db, 'Work', 'Archive/Work');

		expect((await getDrawing(db, there.id))?.path).toBe('Archive/Work/plan.svg');
		expect((await getDrawing(db, moving.id))?.path).toBe('Archive/Work/plan-2.svg');
	});

	it('carries the files beside the drawings, ahead of the drawings', async () => {
		const db = freshDatabase();
		const drawing = await createDrawing(db, { title: 'Plan', folderPath: 'Work' });
		await pushed(db, drawing.id);
		const file = aFile('Work/photo.jpg', 'r-photo');
		await db.files.put(file);

		await moveFolder(db, 'Work', 'Done');

		expect((await db.files.get(['local', file.id]))?.path).toBe('Done/photo.jpg');
		expect((await queued(db)).slice(1, 3)).toEqual([
			['move-file', 'Work/photo.jpg', 'Done/photo.jpg'],
			['move', 'Work/plan.svg', 'Done/plan.svg'],
		]);
	});

	it('withdraws the mkdir of a folder the remote never had, rather than sending it', async () => {
		const db = freshDatabase();
		await createFolder(db, 'Draft');

		await moveFolder(db, 'Draft', 'Final');

		expect(await queued(db)).toEqual([['mkdir', 'Final']]);
	});
});

describe('renameFolder', () => {
	it('renames in place, as the name is cleaned, and answers the new path', async () => {
		const db = freshDatabase();
		await createFolder(db, 'Work');
		await createFolder(db, 'Inner', { parentPath: 'Work' });

		expect(await renameFolder(db, 'Work/Inner', 'Q3: plans?')).toBe('Work/Q3 plans');
		expect(await renameFolder(db, 'Work/Q3 plans', '///', { unnamed: 'Untitled' })).toBe(
			'Work/Untitled'
		);
		expect(await folderTree(db)).toEqual(['Work', 'Work/Untitled']);
	});

	it('never queues the removal of a folder renamed only in case, the same directory to Dropbox', async () => {
		const db = freshDatabase();
		await createFolder(db, 'Work');
		await createFolder(db, 'Inner', { parentPath: 'Work' });
		await bound(db, 'Work');
		await bound(db, 'Work/Inner');
		await db.opQueue.clear();

		expect(await renameFolder(db, 'Work', 'work')).toBe('work');

		expect(await folderTree(db)).toEqual(['work', 'work/Inner']);
		expect((await queued(db)).filter(([op]) => op === 'rmdir')).toEqual([]);
	});

	it('withdraws a queued removal of the folder made again in another case', async () => {
		const db = freshDatabase();
		await createFolder(db, 'Work');
		await bound(db, 'Work');
		await db.opQueue.clear();
		await deleteFolder(db, 'Work');
		expect(await queued(db)).toEqual([['rmdir', 'Work']]);

		await createFolder(db, 'work');

		expect(await queued(db)).toEqual([['mkdir', 'work']]);
	});
});

describe("the provider's case rule for the folders' ops", () => {
	/** A source on `provider`, showing, as a connect leaves one. */
	const onProvider = async (provider: 'gdrive' | 'dropbox' | 'onedrive') => {
		const db = freshDatabase();
		await db.syncState.put({ connectionId: 'c1', provider, clientId: 'this-browser' });
		await db.prefs.put({ key: 'activeConnection', value: 'c1' });
		return db;
	};

	it.each(['dropbox', 'onedrive'] as const)(
		'on %s, queues no removal of a folder renamed only in case, the directory it lands on',
		async (provider) => {
			const db = await onProvider(provider);
			await createFolder(db, 'Work');
			await bound(db, 'Work');
			await db.opQueue.clear();

			await renameFolder(db, 'Work', 'work');

			expect((await queued(db)).filter(([op]) => op === 'rmdir')).toEqual([]);
		}
	);

	it('on Google Drive, removes the folder renamed only in case, a directory of its own there', async () => {
		const db = await onProvider('gdrive');
		await createFolder(db, 'Work');
		await bound(db, 'Work');
		await db.opQueue.clear();

		await renameFolder(db, 'Work', 'work');

		expect(await queued(db)).toEqual([
			['mkdir', 'work'],
			['rmdir', 'Work'],
		]);
	});

	it.each(['dropbox', 'onedrive'] as const)(
		'on %s, withdraws the removal of a folder made again in another case, or one inside it',
		async (provider) => {
			const db = await onProvider(provider);
			await createFolder(db, 'Work');
			await bound(db, 'Work');
			await db.opQueue.clear();
			await deleteFolder(db, 'Work');

			await createFolder(db, 'work');
			await createFolder(db, 'sub', { parentPath: 'work' });

			expect((await queued(db)).filter(([op]) => op === 'rmdir')).toEqual([]);
		}
	);

	it('on Google Drive, keeps the removal of a folder made again in another case, or one inside it', async () => {
		const db = await onProvider('gdrive');
		await createFolder(db, 'Work');
		await bound(db, 'Work');
		await db.opQueue.clear();
		await deleteFolder(db, 'Work');

		await createFolder(db, 'work');
		await createFolder(db, 'sub', { parentPath: 'work' });

		expect(await queued(db)).toEqual([
			['rmdir', 'Work'],
			['mkdir', 'work'],
			['mkdir', 'work/sub'],
		]);
	});

	it('on Google Drive, still withdraws the removal of the folder made again as it was spelled', async () => {
		const db = await onProvider('gdrive');
		await createFolder(db, 'Work');
		await bound(db, 'Work');
		await db.opQueue.clear();
		await deleteFolder(db, 'Work');

		await createFolder(db, 'Work');

		expect(await queued(db)).toEqual([['mkdir', 'Work']]);
	});

	it('refuses a folder beside one of the same name in another case, on Google Drive too', async () => {
		const db = await onProvider('gdrive');
		await createFolder(db, 'Work');

		expect(await createFolder(db, 'work')).toBeUndefined();
		expect(await folderTree(db)).toEqual(['Work']);
	});
});

describe('deleteFolder', () => {
	it('tombstones every drawing inside and removes every folder, rmdirs after the deletes', async () => {
		const db = freshDatabase();
		const outer = await createDrawing(db, { title: 'Outer', folderPath: 'Work' });
		const inner = await createDrawing(db, { title: 'Inner', folderPath: 'Work/Deep' });
		const outside = await createDrawing(db, { title: 'Outside' });
		await updateDrawing(db, outer.id, { remoteId: 'r-outer', dirty: 0 });
		await updateDrawing(db, inner.id, { remoteId: 'r-inner', dirty: 0 });
		await db.opQueue.clear();
		await bound(db, 'Work');
		await bound(db, 'Work/Deep');

		const deleted = await deleteFolder(db, 'Work');

		expect(await folderTree(db)).toEqual([]);
		expect((await getDrawing(db, outer.id))?.deletedLocally).toBe(1);
		expect((await getDrawing(db, inner.id))?.deletedLocally).toBe(1);
		expect((await getDrawing(db, outside.id))?.deletedLocally).toBe(0);
		expect((await queued(db)).map(([op]) => op)).toEqual([
			'delete',
			'delete',
			'rmdir',
			'rmdir',
		]);
		expect(deleted.path).toBe('Work');
		expect(deleted.folders.map((folder) => folder.path)).toEqual(['Work', 'Work/Deep']);
		expect(deleted.drawings.map((drawing) => drawing.deletedLocally)).toEqual([0, 0]);
		expect(deleted.drawings.map((drawing) => drawing.id).sort()).toEqual(
			[outer.id, inner.id].sort()
		);
	});

	it('keeps a file that is not a drawing, and the folders that hold it', async () => {
		const db = freshDatabase();
		const drawing = await createDrawing(db, { title: 'Plan', folderPath: 'Work/Pics' });
		await createFolder(db, 'Empty', { parentPath: 'Work' });
		await db.files.put(aFile('Work/Pics/photo.jpg', 'r-photo'));

		const deleted = await deleteFolder(db, 'Work');

		expect(await folderTree(db)).toEqual(['Work', 'Work/Pics']);
		expect(await db.files.count()).toBe(1);
		expect((await getDrawing(db, drawing.id))?.deletedLocally).toBe(1);
		expect(deleted.folders.map((folder) => folder.path)).toEqual(['Work/Empty']);
	});

	it('withdraws the mkdirs of folders never sent, and leaves a deleted drawing alone', async () => {
		const db = freshDatabase();
		await createFolder(db, 'Work');
		const gone = await createDrawing(db, { title: 'Gone', folderPath: 'Work' });
		await deleteDrawing(db, gone.id);

		const deleted = await deleteFolder(db, 'Work');

		expect(deleted.drawings).toEqual([]);
		// The drawing's own delete, as it was; no mkdir, and no rmdir for a
		// folder the remote never had.
		expect(await queued(db)).toEqual([['delete', 'Work/gone.svg']]);
	});

	it('refuses the root', async () => {
		const db = freshDatabase();
		await expect(deleteFolder(db, '')).rejects.toThrow(/root folder/);
	});
});

describe('moveDrawing', () => {
	it('moves a drawing into a folder, making it, and queues the move the provider needs', async () => {
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan' });
		await pushed(db, made.id);

		const moved = await moveDrawing(db, made.id, 'Work/Q3');

		expect(moved.path).toBe('Work/Q3/plan.svg');
		expect(moved.dirty).toBe(0);
		expect(await folderTree(db)).toEqual(['Work', 'Work/Q3']);
		expect(await queued(db)).toEqual([['move', 'plan.svg', 'Work/Q3/plan.svg']]);
	});

	it('moves one never pushed with no move: its write goes wherever it is', async () => {
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan', folderPath: 'Work' });

		await moveDrawing(db, made.id, '');

		expect((await getDrawing(db, made.id))?.path).toBe('plan.svg');
		expect((await queued(db)).map(([op]) => op)).toEqual(['write']);
	});

	it('takes a free name beside one there already, and the spelling the folder has', async () => {
		const db = freshDatabase();
		await createDrawing(db, { title: 'Plan', folderPath: 'Work' });
		const made = await createDrawing(db, { title: 'Plan' });

		const moved = await moveDrawing(db, made.id, 'work');

		expect(moved.path).toBe('Work/plan-2.svg');
		expect(await folderTree(db)).toEqual(['Work']);
	});

	it('changes nothing for a drawing moved where it is, and refuses one deleted', async () => {
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan', folderPath: 'Work' });
		const before = await queued(db);

		expect((await moveDrawing(db, made.id, 'Work')).path).toBe('Work/plan.svg');
		expect(await queued(db)).toEqual(before);

		await deleteDrawing(db, made.id);
		await expect(moveDrawing(db, made.id, '')).rejects.toThrow(/no drawing/);
	});
});
