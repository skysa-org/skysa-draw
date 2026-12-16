import { readDrawingId } from '@skysa/draw-core';
import { describe, expect, it } from 'vitest';

import { type DrawDatabase, LOCAL_CONNECTION_ID } from '../../src/store/db.js';
import { deletedHere } from '../../src/store/deletedHere.js';
import {
	createDrawing,
	deleteDrawing,
	getDrawing,
	keepInDeleted,
	saveDrawing,
} from '../../src/store/drawings.js';
import { createFolder, deleteFolder, folderRow } from '../../src/store/folders.js';
import { SourceGoneError, undeleteDrawing, undeleteFolder } from '../../src/store/undelete.js';
import { freshDatabase } from '../support/db.js';
import { folderTree, listDrawings, svgOf, updateDrawing } from '../support/drawingRows.js';

const ops = async (db: DrawDatabase) =>
	(await db.opQueue.orderBy('seq').toArray()).map((op) => [op.op, op.path]);

/** A drawing deleted as the editor deletes one: the row as it was, then the delete. */
const deleted = async (db: DrawDatabase, id: string) => {
	const row = await getDrawing(db, id);
	if (row === undefined) throw new Error('no row');
	await deleteDrawing(db, id);
	return row;
};

/** What a push of the delete leaves: no row at all. */
const purged = (db: DrawDatabase, id: string) => db.drawings.where('id').equals(id).delete();

describe('undeleteDrawing', () => {
	it('restores the tombstone, withdrawing its delete and owing a write', async () => {
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan' });
		await updateDrawing(db, made.id, { remoteId: 'r-plan', dirty: 0 });
		await db.opQueue.clear();
		const row = await deleted(db, made.id);

		const back = await undeleteDrawing(db, row);

		expect(back.deletedLocally).toBe(0);
		expect(back.remoteId).toBe('r-plan');
		expect((await getDrawing(db, made.id))?.deletedLocally).toBe(0);
		expect(await ops(db)).toEqual([['write', 'plan.svg']]);
		expect(await deletedHere.has(db, made)).toBe(false);
	});

	it('makes it again once the delete has been sent, the same id, cut loose from the file', async () => {
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan', folderPath: 'Work' });
		await updateDrawing(db, made.id, { remoteId: 'r-plan', remoteVersion: 'v1', dirty: 0 });
		const row = await deleted(db, made.id);
		await purged(db, made.id);
		await db.folders.clear();
		await db.opQueue.clear();

		const back = await undeleteDrawing(db, row);

		expect(back).toMatchObject({ id: made.id, path: 'Work/plan.svg', dirty: 1 });
		expect(back.remoteId).toBeUndefined();
		expect(back.remoteVersion).toBeUndefined();
		expect(back.createdAt).toBe(made.createdAt);
		expect(await folderTree(db)).toEqual(['Work']);
		expect(await ops(db)).toEqual([['write', 'Work/plan.svg']]);
	});

	it('moves whatever took the name meanwhile to a free one beside it', async () => {
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan' });
		const row = await deleted(db, made.id);
		const newcomer = await createDrawing(db, { title: 'Plan' });
		expect(newcomer.path).toBe('plan.svg');

		await undeleteDrawing(db, row);

		expect((await getDrawing(db, made.id))?.path).toBe('plan.svg');
		expect((await getDrawing(db, newcomer.id))?.path).toBe('plan-2.svg');
	});

	it('makes one purged again under a free name where its own is taken', async () => {
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan' });
		const row = await deleted(db, made.id);
		await purged(db, made.id);
		await createDrawing(db, { title: 'Plan' });

		const back = await undeleteDrawing(db, row);

		expect(back.path).toBe('plan-2.svg');
	});

	it('keeps an unsent edit beside the drawing where a pull changed the tombstone meanwhile', async () => {
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan' });
		await saveDrawing(db, made.id, svgOf('mine'));
		const row = await deleted(db, made.id);
		await updateDrawing(db, made.id, { text: svgOf('theirs', made.id), contentHash: 'other' });

		await undeleteDrawing(db, row);

		const all = await listDrawings(db);
		expect(all).toHaveLength(2);
		const copy = all.find((each) => each.id !== made.id);
		expect(copy?.text).toContain('mine');
		expect(readDrawingId(copy?.text ?? '')).toBe(copy?.id);
		expect(copy?.path).toMatch(/^plan \(conflict .*\)\.svg$/);
		expect((await getDrawing(db, made.id))?.text).toContain('theirs');
	});

	it('keeps the edit once however many times Undo is pressed, at once or one after another', async () => {
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan' });
		await saveDrawing(db, made.id, svgOf('mine'));
		const row = await deleted(db, made.id);
		await updateDrawing(db, made.id, { text: svgOf('theirs', made.id), contentHash: 'other' });

		await Promise.all([undeleteDrawing(db, row), undeleteDrawing(db, row)]);
		await undeleteDrawing(db, row);

		expect(await listDrawings(db)).toHaveLength(2);
	});

	it('leaves the drawing deleted where its edit cannot be kept beside it, and so can be tried again', async () => {
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan' });
		await saveDrawing(db, made.id, svgOf('mine'));
		const row = await deleted(db, made.id);
		await updateDrawing(db, made.id, { text: svgOf('theirs', made.id), contentHash: 'other' });
		// A copy whose text names no drawing cannot be made.
		const broken = { ...row, text: 'not a drawing' };

		await expect(undeleteDrawing(db, broken)).rejects.toThrow();
		expect(await listDrawings(db)).toEqual([]);

		await undeleteDrawing(db, row);
		expect(await listDrawings(db)).toHaveLength(2);
	});

	it('refuses a source gone from the device, and leaves the drawing as deleted as it was', async () => {
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan' });
		const row = { ...(await deleted(db, made.id)), connectionId: 'gone' };
		await purged(db, made.id);

		await expect(undeleteDrawing(db, row)).rejects.toThrow(SourceGoneError);
		expect(await listDrawings(db)).toEqual([]);
	});
});

describe('undeleteFolder', () => {
	it('puts the folders back and brings every drawing back into them', async () => {
		const db = freshDatabase();
		await createFolder(db, 'Empty', { parentPath: 'Work' });
		const outer = await createDrawing(db, { title: 'Outer', folderPath: 'Work' });
		const inner = await createDrawing(db, { title: 'Inner', folderPath: 'Work/Deep' });
		await updateDrawing(db, inner.id, { remoteId: 'r-inner', dirty: 0 });
		await db.folders.where('path').equals('Work').modify({ remoteId: 'dir-work' });
		await db.opQueue.clear();
		const gone = await deleteFolder(db, 'Work');
		// The inner one's delete has been sent and its tombstone purged.
		await purged(db, inner.id);

		const back = await undeleteFolder(db, gone);

		expect(back.map((each) => each.id).sort()).toEqual([outer.id, inner.id].sort());
		expect(await folderTree(db)).toEqual(['Work', 'Work/Deep', 'Work/Empty']);
		expect((await listDrawings(db)).map((each) => each.path).sort()).toEqual([
			'Work/Deep/inner.svg',
			'Work/outer.svg',
		]);
		const queued = await ops(db);
		// The rmdir withdrawn by the mkdir that makes the folder again.
		expect(queued.filter(([op]) => op === 'rmdir')).toEqual([]);
		expect(queued.filter(([op]) => op === 'mkdir')).toEqual([
			['mkdir', 'Work'],
			['mkdir', 'Work/Deep'],
			['mkdir', 'Work/Empty'],
		]);
	});

	it('goes into a folder made again meanwhile, however it is cased', async () => {
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan', folderPath: 'Work' });
		const gone = await deleteFolder(db, 'Work');
		await purged(db, made.id);
		await createFolder(db, 'work');

		await undeleteFolder(db, gone);

		expect(await folderTree(db)).toEqual(['work']);
		expect((await getDrawing(db, made.id))?.path).toBe('work/plan.svg');
	});

	it('brings a tombstone into a folder made again meanwhile in another case, not beside it', async () => {
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan', folderPath: 'Work' });
		await db.drawings.update([made.connectionId, made.id], { remoteId: 'r-plan' });
		const gone = await deleteFolder(db, 'Work');
		await createFolder(db, 'work');

		await undeleteFolder(db, gone);

		expect(await folderTree(db)).toEqual(['work']);
		expect((await getDrawing(db, made.id))?.path).toBe('work/plan.svg');
		// The remote still has its file under the old spelling: moved there.
		const queued = await db.opQueue.where('drawingId').equals(made.id).toArray();
		expect(queued.map((op) => [op.op, op.path, op.targetPath])).toEqual(
			expect.arrayContaining([['move', 'Work/plan.svg', 'work/plan.svg']])
		);
		expect(queued.some((op) => op.op === 'delete')).toBe(false);
	});
});

describe('undeleteDrawing, where the source holds a folder in two cases', () => {
	it('brings a tombstone back into its own folder, not the one spelled another way', async () => {
		// Drive tells `Work` from `work`, and a pull keeps both as it found them.
		const db = freshDatabase();
		await createFolder(db, 'Work');
		const made = await createDrawing(db, { title: 'Plan', folderPath: 'Work' });
		await db.folders.put(folderRow(LOCAL_CONNECTION_ID, 'work', Date.now()));
		await updateDrawing(db, made.id, { path: 'work/plan.svg' });
		const row = await deleted(db, made.id);

		await undeleteDrawing(db, row);

		expect((await getDrawing(db, made.id))?.path).toBe('work/plan.svg');
	});
});

describe("undeleteFolder, by the provider's case rule", () => {
	/** A source on `provider`, showing, as a connect leaves one. */
	const onProvider = async (provider: 'gdrive' | 'dropbox' | 'onedrive') => {
		const db = freshDatabase();
		await db.syncState.put({ connectionId: 'c1', provider, clientId: 'this-browser' });
		await db.prefs.put({ key: 'activeConnection', value: 'c1' });
		return db;
	};

	/** Drive holding `Work` and its twin `work`, made elsewhere, a drawing in each. */
	const twins = async () => {
		const db = await onProvider('gdrive');
		await createFolder(db, 'Work');
		await db.folders.put(folderRow('c1', 'work', Date.now()));
		const mine = await createDrawing(db, { title: 'Plan', folderPath: 'Work' });
		const theirs = await createDrawing(db, { title: 'Plan', folderPath: 'work' });
		// As a pull keeps it, under the name it has there.
		await updateDrawing(db, theirs.id, {
			path: 'work/plan.svg',
			remoteId: 'r-theirs',
			dirty: 0,
		});
		await updateDrawing(db, mine.id, { remoteId: 'r-mine', dirty: 0 });
		await db.opQueue.clear();
		return { db, mine, theirs };
	};

	it.each([
		['once its delete was sent', true],
		['while its tombstone waits', false],
	])(
		'on Google Drive, puts `Work` back with its drawing, %s, and leaves its twin `work` alone',
		async (_when, sent) => {
			const { db, mine, theirs } = await twins();
			const gone = await deleteFolder(db, 'Work');
			if (sent) await purged(db, mine.id);

			await undeleteFolder(db, gone);

			expect([...(await folderTree(db))].sort()).toEqual(['Work', 'work']);
			expect((await getDrawing(db, mine.id))?.path).toBe('Work/plan.svg');
			const twin = await getDrawing(db, theirs.id);
			expect(twin?.path).toBe('work/plan.svg');
			expect(twin?.dirty).toBe(0);
			const queued = await ops(db);
			expect(queued.filter(([op]) => op === 'mkdir')).toEqual([['mkdir', 'Work']]);
			expect(queued.some(([op, path]) => op === 'move' && path?.startsWith('work/'))).toBe(
				false
			);
		}
	);

	it.each(['dropbox', 'onedrive'] as const)(
		'on %s, still goes into the folder made again meanwhile in another case',
		async (provider) => {
			const db = await onProvider(provider);
			const made = await createDrawing(db, { title: 'Plan', folderPath: 'Work' });
			const gone = await deleteFolder(db, 'Work');
			await purged(db, made.id);
			await createFolder(db, 'work');

			await undeleteFolder(db, gone);

			expect(await folderTree(db)).toEqual(['work']);
			expect((await getDrawing(db, made.id))?.path).toBe('work/plan.svg');
		}
	);
});

describe('undeleteDrawing, where two case twins took the name meanwhile', () => {
	it('on Google Drive, moves each to a free name of its own', async () => {
		const db = freshDatabase();
		await db.syncState.put({
			connectionId: 'c1',
			provider: 'gdrive',
			clientId: 'this-browser',
		});
		await db.prefs.put({ key: 'activeConnection', value: 'c1' });
		const made = await createDrawing(db, { title: 'Plan', folderPath: 'Work' });
		const row = await deleted(db, made.id);
		const lower = await createDrawing(db, { title: 'Plan', folderPath: 'Work' });
		const upper = await createDrawing(db, { title: 'Other', folderPath: 'Work' });
		await updateDrawing(db, lower.id, { path: 'Work/plan.svg' });
		await updateDrawing(db, upper.id, { path: 'Work/Plan.svg' });

		await undeleteDrawing(db, row);

		const moved = [
			(await getDrawing(db, lower.id))?.path,
			(await getDrawing(db, upper.id))?.path,
		];
		expect((await getDrawing(db, made.id))?.path).toBe('Work/plan.svg');
		expect([...moved].sort()).toEqual(['Work/plan-2.svg', 'Work/plan-3.svg']);
	});
});

describe('keepInDeleted', () => {
	it('keeps the edits the delete took in the tombstone, still deleted and owing nothing more', async () => {
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan' });
		const before = await deleted(db, made.id);
		const queued = await db.opQueue.toArray();

		const offered = await keepInDeleted(db, before, svgOf('mine'));

		const tombstone = await getDrawing(db, made.id);
		expect(tombstone?.deletedLocally).toBe(1);
		expect(tombstone?.text).toContain('mine');
		expect(offered).toEqual(tombstone);
		expect(await db.opQueue.toArray()).toEqual(queued);
		await undeleteDrawing(db, offered);
		expect((await listDrawings(db)).map((each) => each.text)).toEqual([tombstone?.text]);
	});

	it('leaves a tombstone a pull changed meanwhile, and the undo keeps the edits beside it', async () => {
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan' });
		const before = await deleted(db, made.id);
		await updateDrawing(db, made.id, { text: svgOf('theirs', made.id), contentHash: 'other' });

		const offered = await keepInDeleted(db, before, svgOf('mine'));

		expect(offered.text).toContain('mine');
		expect((await getDrawing(db, made.id))?.text).toContain('theirs');
		await undeleteDrawing(db, offered);
		const texts = (await listDrawings(db)).map((each) => each.text);
		expect(texts).toHaveLength(2);
		expect(texts.some((text) => text.includes('mine'))).toBe(true);
	});

	it('answers the edits where the delete was sent and the tombstone purged, for the undo to make it from', async () => {
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan' });
		const before = await deleted(db, made.id);
		await purged(db, made.id);

		const offered = await keepInDeleted(db, before, svgOf('mine'));

		expect(await getDrawing(db, made.id)).toBeUndefined();
		await undeleteDrawing(db, offered);
		expect((await getDrawing(db, made.id))?.text).toContain('mine');
	});

	it('answers the drawing as it was, clean, with no edits, so the undo keeps no copy of what the remote had', async () => {
		const db = freshDatabase();
		const made = await createDrawing(db, { title: 'Plan' });
		await updateDrawing(db, made.id, { remoteId: 'r-plan', dirty: 0 });
		const before = await deleted(db, made.id);

		const offered = await keepInDeleted(db, before, before.text);
		await updateDrawing(db, made.id, { text: svgOf('theirs', made.id), contentHash: 'other' });
		await undeleteDrawing(db, offered);

		expect(offered).toEqual(before);
		expect((await listDrawings(db)).map((each) => each.path)).toEqual(['plan.svg']);
	});
});
