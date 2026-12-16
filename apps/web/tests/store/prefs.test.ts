import { describe, expect, it } from 'vitest';

import {
	bindConnection,
	detachConnection,
	finishImport,
	rememberAccount,
} from '../../src/store/connection.js';
import { LOCAL_CONNECTION_ID } from '../../src/store/db.js';
import { createDrawing, deleteDrawing } from '../../src/store/drawings.js';
import { createFolder, deleteFolder, moveFolder, renameFolder } from '../../src/store/folders.js';
import { getLastFolder, mergeLastOpen, rememberFolder } from '../../src/store/lastOpen.js';
import { getOpenFolders, setFoldersOpen } from '../../src/store/openFolders.js';
import { getPins, setDrawingPinned, setFolderPin } from '../../src/store/pins.js';
import { PREF_KEYS, sourceKey, type SourcePref } from '../../src/store/prefs.js';
import { heldFor } from '../../src/store/sourcePrefs.js';
import { createDexieSyncStore } from '../../src/sync/store.js';
import { freshDatabase } from '../support/db.js';
import { importedFile } from '../support/drawingRows.js';

/**
 * What this device keeps of how a source's library is shown, in `prefs`, never
 * synced: the folders open, the pins, and the folder open last
 * (docs/decisions/0007-folders.md, "Kept on this device").
 */

const LOCAL = LOCAL_CONNECTION_ID;
const scope = { connectionId: LOCAL };
const open = (db = freshDatabase(), connectionId = LOCAL) => getOpenFolders(db, connectionId);

/** `Work`, `Work/Old` and `Home`, made on this device. */
const folders = async () => {
	const db = freshDatabase();
	await createFolder(db, 'Work', scope);
	await createFolder(db, 'Old', { ...scope, parentPath: 'Work' });
	await createFolder(db, 'Home', scope);
	return db;
};

describe('which folders are open', () => {
	it('keeps what is opened, lets go of what is shut, and is per source', async () => {
		const db = freshDatabase();
		expect(await open(db)).toEqual([]);
		await setFoldersOpen(db, LOCAL, ['Work', 'Work/Old'], true);
		await setFoldersOpen(db, LOCAL, ['Home'], true);
		await setFoldersOpen(db, LOCAL, ['Work'], false);
		await setFoldersOpen(db, 'c-other', ['Elsewhere'], true);

		expect(await open(db)).toEqual(['Work/Old', 'Home']);
		expect(await open(db, 'c-other')).toEqual(['Elsewhere']);
	});

	it('keeps the newest 500, a folder opened again being the newest', async () => {
		const db = freshDatabase();
		const many = Array.from({ length: 500 }, (_, at) => `F${String(at)}`);
		await setFoldersOpen(db, LOCAL, many, true);
		await setFoldersOpen(db, LOCAL, ['F0'], true);
		await setFoldersOpen(db, LOCAL, ['New'], true);

		const kept = await open(db);
		expect(kept).toHaveLength(500);
		expect(kept).not.toContain('F1');
		expect(kept.slice(-2)).toEqual(['F0', 'New']);
	});

	it('reads a row it cannot use as none', async () => {
		const db = freshDatabase();
		await db.prefs.put({ key: sourceKey('openFolders', LOCAL), value: '{not json' });
		expect(await open(db)).toEqual([]);
	});

	it('follows a folder renamed or moved, and lets go of one deleted', async () => {
		const db = await folders();
		await setFoldersOpen(db, LOCAL, ['Work', 'Work/Old', 'Home'], true);

		await renameFolder(db, 'Work', 'Job', scope);
		expect(await open(db)).toEqual(['Job', 'Job/Old', 'Home']);

		await moveFolder(db, 'Job', 'Home/Job', scope);
		expect(await open(db)).toEqual(['Home/Job', 'Home/Job/Old', 'Home']);

		await deleteFolder(db, 'Home/Job', scope);
		expect(await open(db)).toEqual(['Home']);
	});

	it('keeps a folder open that a delete kept for a file in it', async () => {
		const db = await folders();
		await db.files.put({
			connectionId: LOCAL,
			id: 'f1',
			path: 'Work/Old/notes.txt',
			size: 1,
		});
		await setFoldersOpen(db, LOCAL, ['Work', 'Work/Old', 'Home'], true);

		await deleteFolder(db, 'Work', scope);

		expect(await open(db)).toEqual(['Work', 'Work/Old', 'Home']);
	});

	it('follows a folder a sync renames, and lets go of one it deletes', async () => {
		const db = freshDatabase();
		await bindConnection(db, { connectionId: 'c-ada', provider: 'dropbox' });
		await finishImport(db, 'c-ada');
		const store = createDexieSyncStore(db, { connectionId: 'c-ada' });
		await store.applyChanges({
			changes: [
				{ kind: 'ensure-folder', path: 'Work' },
				{ kind: 'ensure-folder', path: 'Work/Old' },
			],
		});
		await setFoldersOpen(db, 'c-ada', ['Work', 'Work/Old'], true);
		await setFolderPin(db, 'c-ada', 'Work/Old', 'bottom');

		await store.applyChanges({ changes: [{ kind: 'move-folder', from: 'Work', to: 'Job' }] });
		expect(await open(db, 'c-ada')).toEqual(['Job', 'Job/Old']);
		expect([...(await getPins(db, 'c-ada')).bottomFolders]).toEqual(['Job/Old']);

		await store.applyChanges({ changes: [{ kind: 'delete-folder', path: 'Job' }] });
		expect(await open(db, 'c-ada')).toEqual([]);
		expect([...(await getPins(db, 'c-ada')).bottomFolders]).toEqual([]);
	});
});

describe('pinned folders', () => {
	it('pins a folder to one end at a time, and unpins it from either', async () => {
		const db = await folders();
		await setFolderPin(db, LOCAL, 'Work', 'top');
		await setFolderPin(db, LOCAL, 'Home', 'bottom');
		expect(await getPins(db, LOCAL)).toMatchObject({
			folders: new Set(['Work']),
			bottomFolders: new Set(['Home']),
		});

		await setFolderPin(db, LOCAL, 'Work', 'bottom');
		expect(await getPins(db, LOCAL)).toMatchObject({
			folders: new Set(),
			bottomFolders: new Set(['Home', 'Work']),
		});

		await setFolderPin(db, LOCAL, 'Work', undefined);
		expect((await getPins(db, LOCAL)).bottomFolders).toEqual(new Set(['Home']));
	});

	it('lets go of one no longer there when any folder’s pin changes', async () => {
		const db = await folders();
		await db.prefs.put({
			key: sourceKey('pinnedFolders', LOCAL),
			value: JSON.stringify(['Gone', 'Work']),
		});
		await setFolderPin(db, LOCAL, 'Home', 'top');
		expect((await getPins(db, LOCAL)).folders).toEqual(new Set(['Work', 'Home']));
	});

	it('follows a folder renamed or moved, at either end, and lets go of one deleted', async () => {
		const db = await folders();
		await setFolderPin(db, LOCAL, 'Work/Old', 'top');
		await setFolderPin(db, LOCAL, 'Work', 'bottom');

		await renameFolder(db, 'Work', 'Job', scope);
		expect(await getPins(db, LOCAL)).toMatchObject({
			folders: new Set(['Job/Old']),
			bottomFolders: new Set(['Job']),
		});

		await deleteFolder(db, 'Job', scope);
		expect(await getPins(db, LOCAL)).toMatchObject({
			folders: new Set(),
			bottomFolders: new Set(),
		});
	});
});

describe('pinned drawings', () => {
	it('keeps a drawing pinned by its id through a move, and lets go of one gone', async () => {
		const db = await folders();
		const kite = await createDrawing(db, { ...scope, title: 'Kite' });
		const plan = await createDrawing(db, { ...scope, title: 'Plan', folderPath: 'Work' });
		await setDrawingPinned(db, LOCAL, kite.id, true);
		await setDrawingPinned(db, LOCAL, plan.id, true);
		await renameFolder(db, 'Work', 'Job', scope);
		expect((await getPins(db, LOCAL)).drawings).toEqual(new Set([kite.id, plan.id]));

		await setDrawingPinned(db, LOCAL, kite.id, false);
		expect((await getPins(db, LOCAL)).drawings).toEqual(new Set([plan.id]));

		// Deleted here and not yet gone: kept, so taking it back keeps its pin.
		await deleteDrawing(db, plan.id, scope);
		await setDrawingPinned(db, LOCAL, kite.id, true);
		expect((await getPins(db, LOCAL)).drawings).toEqual(new Set([plan.id, kite.id]));

		await db.drawings.delete([LOCAL, plan.id]);
		await setDrawingPinned(db, LOCAL, kite.id, true);
		expect((await getPins(db, LOCAL)).drawings).toEqual(new Set([kite.id]));
	});
});

describe('the folder open last', () => {
	it('is remembered per source, and none until one is', async () => {
		const db = freshDatabase();
		expect(await getLastFolder(db, LOCAL)).toBeUndefined();
		await rememberFolder(db, LOCAL, 'Work');
		await rememberFolder(db, 'c-other', 'Home');
		expect(await getLastFolder(db, LOCAL)).toBe('Work');
		expect(await getLastFolder(db, 'c-other')).toBe('Home');
	});

	it('merges as its own where it has one, else the first carried', () => {
		const work = JSON.stringify({ folder: 'Work' });
		const home = JSON.stringify({ folder: 'Home' });
		expect(mergeLastOpen(work, [home])).toBe(work);
		expect(mergeLastOpen(undefined, ['{bad', home])).toBe(home);
		expect(mergeLastOpen(undefined, ['{bad'])).toBeUndefined();
	});
});

describe('a source’s prefs, wherever its drawings go', () => {
	const ADA = { connectionId: 'c-ada', provider: 'dropbox', accountId: 'dbid:ada' } as const;
	const HELD = heldFor('dropbox:dbid:ada');
	const VALUES: Readonly<Record<SourcePref, string>> = {
		lastOpen: JSON.stringify({ folder: 'Work' }),
		openFolders: JSON.stringify(['Work']),
		pinnedFolders: JSON.stringify(['Work']),
		bottomPinnedFolders: JSON.stringify(['Home']),
		pinnedDrawings: JSON.stringify(['d1']),
	};

	const remembering = (
		db: ReturnType<typeof freshDatabase>,
		connectionId: string,
		values: Partial<Record<SourcePref, string>> = VALUES
	) =>
		db.prefs.bulkPut(
			Object.entries(values).map(([name, value]) => ({
				key: sourceKey(name as SourcePref, connectionId),
				value,
			}))
		);

	const remembered = async (db: ReturnType<typeof freshDatabase>, connectionId: string) => {
		const rows = await db.prefs.bulkGet(PREF_KEYS.map((name) => sourceKey(name, connectionId)));
		return Object.fromEntries(
			PREF_KEYS.flatMap((name, at) => {
				const value = rows[at]?.value;
				return value === undefined ? [] : [[name, value]];
			})
		);
	};

	/** Ada's source, bound, its first import done, with a drawing pulled from it. */
	const connected = async () => {
		const db = freshDatabase();
		await bindConnection(db, ADA);
		await finishImport(db, ADA.connectionId);
		await importedFile(db, {
			connectionId: ADA.connectionId,
			path: 'plan.svg',
			source: '# plan\n',
			remoteId: 'r1',
			remoteVersion: 'v1',
		});
		return db;
	};

	it('waits for the account when the source leaves the device, and comes back with it', async () => {
		const db = await connected();
		await remembering(db, ADA.connectionId);

		await detachConnection(db, { connectionId: ADA.connectionId });

		expect(await db.syncState.get(ADA.connectionId)).toBeUndefined();
		expect(await remembered(db, ADA.connectionId)).toEqual({});
		expect(await remembered(db, HELD)).toEqual(VALUES);

		// Connected again, under the new id a reconnect gets.
		await bindConnection(db, { ...ADA, connectionId: 'c-ada-2' });

		expect(await remembered(db, 'c-ada-2')).toEqual(VALUES);
		expect(await remembered(db, HELD)).toEqual({});
	});

	it('comes back when the account is named only after the bind', async () => {
		const db = freshDatabase();
		await remembering(db, HELD);
		await bindConnection(db, { connectionId: 'c-ada-2', provider: 'dropbox' });
		expect(await remembered(db, 'c-ada-2')).toEqual({});

		await rememberAccount(db, { provider: 'dropbox', accountId: 'dbid:ada' });

		expect(await remembered(db, 'c-ada-2')).toEqual(VALUES);
		expect(await remembered(db, HELD)).toEqual({});
	});

	it('is forgotten with a source whose account nobody named', async () => {
		const db = freshDatabase();
		await bindConnection(db, { connectionId: 'c-anon', provider: 'dropbox' });
		await finishImport(db, 'c-anon');
		await remembering(db, 'c-anon');

		await detachConnection(db, { connectionId: 'c-anon' });

		expect(await remembered(db, 'c-anon')).toEqual({});
		expect((await db.prefs.toArray()).filter((row) => row.key.includes('account:'))).toEqual(
			[]
		);
	});

	it('goes with the device’s own drawings into the first source they go into', async () => {
		const db = freshDatabase();
		await createDrawing(db, { ...scope, title: 'Mine', folderPath: 'Work' });
		await remembering(db, LOCAL);

		await bindConnection(db, ADA);
		// Held until the import is done, which a cancel would go back on.
		expect(await remembered(db, LOCAL)).toEqual(VALUES);
		await finishImport(db, ADA.connectionId);

		expect(await remembered(db, ADA.connectionId)).toEqual(VALUES);
		expect(await remembered(db, LOCAL)).toEqual({});
	});

	it('merges what is carried with what the source has, a folder pinned at one end only', async () => {
		const db = freshDatabase();
		await bindConnection(db, ADA);
		await finishImport(db, ADA.connectionId);
		// Held from another source of the account that left before.
		await remembering(db, HELD, {
			openFolders: JSON.stringify(['Old', 'Work']),
			pinnedFolders: JSON.stringify(['Home']),
			bottomPinnedFolders: JSON.stringify(['Work']),
		});
		await remembering(db, ADA.connectionId, {
			openFolders: JSON.stringify(['Work', 'New']),
			pinnedFolders: JSON.stringify(['Work']),
		});
		await detachConnection(db, { connectionId: ADA.connectionId });

		// The source leaving is the newer: its own last, and its end for a folder both pinned.
		expect(await remembered(db, HELD)).toEqual({
			openFolders: JSON.stringify(['Old', 'Work', 'New']),
			pinnedFolders: JSON.stringify(['Home', 'Work']),
			bottomPinnedFolders: JSON.stringify([]),
		});
	});
});
