import { credentialFor } from '@skysa/client';
import { describe, expect, it } from 'vitest';

import {
	bindConnection,
	connectedSources,
	detachConnection,
	releaseConnection,
} from '../../src/store/connection.js';
import {
	ACTIVE_CONNECTION_KEY,
	activeConnectionId,
	type DrawDatabase,
	type DrawingRecord,
	LOCAL_CONNECTION_ID,
} from '../../src/store/db.js';
import { createDrawing, deleteDrawing, getDrawing, saveDrawing } from '../../src/store/drawings.js';
import { createFolder } from '../../src/store/folders.js';
import { goneSources } from '../../src/store/goneSources.js';
import { movedRows } from '../../src/store/movedRows.js';
import { countOf, isEmpty, type Seen, seenIn, unsyncedIn } from '../../src/store/unsynced.js';
import { createDexieSyncStore, UnboundConnectionError } from '../../src/sync/store.js';
import { holdCredential } from '../support/connection.js';
import { freshDatabase } from '../support/db.js';
import {
	foldersUnder,
	opsUnder,
	pathsUnder,
	pushed as pushedTo,
	svgOf,
} from '../support/drawingRows.js';

const ADA = { connectionId: 'c-ada', provider: 'dropbox', accountId: 'dbid:ada' } as const;
const BOB = { connectionId: 'c-bob', provider: 'dropbox', accountId: 'dbid:bob' } as const;
const ada = { connectionId: ADA.connectionId };

const connected = async () => {
	const db = freshDatabase();
	await bindConnection(db, { ...ADA, displayName: 'ada@example.com' });
	await holdCredential(db, ADA.connectionId);
	await db.syncState.update(ADA.connectionId, {
		cursor: 'cursor-1',
		rootId: 'root-1',
		lastSyncAt: 5,
		accessToken: 'token-1',
		accessTokenExpiresAt: 10,
	});
	return db;
};

const pushed = (db: DrawDatabase, path: string, connectionId: string = ADA.connectionId) =>
	pushedTo(db, path, connectionId);

const shownNow = async (db: DrawDatabase, connectionId: string = ADA.connectionId): Promise<Seen> =>
	seenIn(await unsyncedIn(db, connectionId));

const NOTHING_SEEN: Seen = {
	drawings: new Map(),
	folders: new Set(),
	rmdirs: new Set(),
	files: new Set(),
};

describe('letting a source go', () => {
	it('removes what the remote has, and the source with it when that is everything', async () => {
		const db = await connected();
		await pushed(db, 'Work/plan.svg');
		await pushed(db, 'loose.svg');
		const never = await createDrawing(db, { ...ada, title: 'Never' });
		await deleteDrawing(db, never.id, ada);
		await db.opQueue.add({
			...ada,
			op: 'write',
			drawingId: 'purged-long-ago',
			path: 'purged.svg',
			attempts: 99,
			lastError: 'boom',
			queuedAt: 0,
		});
		expect(isEmpty(await unsyncedIn(db, ADA.connectionId))).toBe(true);

		expect(await detachConnection(db, { connectionId: ADA.connectionId })).toBe(true);

		expect(await db.drawings.count()).toBe(0);
		expect(await db.folders.count()).toBe(0);
		expect(await db.opQueue.count()).toBe(0);
		expect(await db.syncState.count()).toBe(0);
		expect(await credentialFor(db, ADA.connectionId)).toBeUndefined();
		expect(await db.prefs.get(ACTIVE_CONNECTION_KEY)).toBeUndefined();
		expect(await activeConnectionId(db)).toBe(LOCAL_CONNECTION_ID);
	});

	it('leaves the source detached: named as it was, reaching nothing, still in front', async () => {
		const db = await connected();
		await createDrawing(db, { ...ada, title: 'Unsent' });
		const before = await db.syncState.get(ADA.connectionId);
		const started = Date.now();

		await detachConnection(db, { connectionId: ADA.connectionId });

		const state = await db.syncState.get(ADA.connectionId);
		expect(state).toEqual({
			connectionId: ADA.connectionId,
			provider: 'dropbox',
			accountId: 'dbid:ada',
			displayName: 'ada@example.com',
			clientId: before?.clientId,
			detached: { at: state?.detached?.at, reason: 'revoked' },
		});
		expect(state?.detached?.at).toBeGreaterThanOrEqual(started);
		expect(await credentialFor(db, ADA.connectionId)).toBeUndefined();
		expect(await activeConnectionId(db)).toBe(ADA.connectionId);

		await detachConnection(db, { connectionId: ADA.connectionId, reason: 'interrupted' });
		expect(await db.syncState.get(ADA.connectionId)).toEqual(state);
		expect(await pathsUnder(db, ADA.connectionId)).toEqual(['unsent.svg']);
	});

	it('keeps everything while a resumed source has not been verified', async () => {
		const db = await connected();
		await pushed(db, 'Work/plan.svg');
		await pushed(db, 'loose.svg');
		await db.syncState.update(ADA.connectionId, { resumeUnverified: true });

		await detachConnection(db, { connectionId: ADA.connectionId });

		expect(await pathsUnder(db, ADA.connectionId)).toEqual(['Work/plan.svg', 'loose.svg']);
		expect(await foldersUnder(db, ADA.connectionId)).toEqual(['Work']);
		expect(await db.syncState.get(ADA.connectionId)).toMatchObject({
			resumeUnverified: true,
			detached: { reason: 'revoked' },
		});
		expect((await unsyncedIn(db, ADA.connectionId)).drawings).toHaveLength(2);
	});

	it('touches nothing of another source, and never fills the device’s own pile', async () => {
		const db = await connected();
		await bindConnection(db, BOB);
		await holdCredential(db, BOB.connectionId);
		await pushed(db, 'Work/his.svg', BOB.connectionId);
		const hisUnsent = await createDrawing(db, { connectionId: BOB.connectionId, title: 'His' });
		await db.drawings.add({ ...hisUnsent, connectionId: ADA.connectionId, path: 'hers.svg' });
		await pushed(db, 'Work/hers-sent.svg');
		const bobBefore = {
			drawings: await db.drawings.where('connectionId').equals(BOB.connectionId).toArray(),
			folders: await db.folders.where('connectionId').equals(BOB.connectionId).toArray(),
			ops: await db.opQueue.where('connectionId').equals(BOB.connectionId).toArray(),
			state: await db.syncState.get(BOB.connectionId),
		};

		await detachConnection(db, { connectionId: ADA.connectionId });

		expect(await db.drawings.where('connectionId').equals(BOB.connectionId).toArray()).toEqual(
			bobBefore.drawings
		);
		expect(await db.folders.where('connectionId').equals(BOB.connectionId).toArray()).toEqual(
			bobBefore.folders
		);
		expect(await db.opQueue.where('connectionId').equals(BOB.connectionId).toArray()).toEqual(
			bobBefore.ops
		);
		expect(await db.syncState.get(BOB.connectionId)).toEqual(bobBefore.state);
		expect(await credentialFor(db, BOB.connectionId)).toBeDefined();
		expect(await activeConnectionId(db)).toBe(BOB.connectionId);

		await detachConnection(db, { connectionId: BOB.connectionId });

		expect(await pathsUnder(db, ADA.connectionId)).toEqual(['hers.svg']);
		expect(await pathsUnder(db, BOB.connectionId)).toEqual(['his.svg']);
		expect(await pathsUnder(db, LOCAL_CONNECTION_ID)).toEqual([]);
		expect(await foldersUnder(db, LOCAL_CONNECTION_ID)).toEqual([]);
		expect(await opsUnder(db, LOCAL_CONNECTION_ID)).toEqual([]);
	});

	it('changes nothing when it did not happen', async () => {
		const db = await connected();
		const sent = await pushed(db, 'sent.svg');

		expect(
			await detachConnection(db, { connectionId: ADA.connectionId, ifUnchangedSince: -1 })
		).toBe(false);

		expect(await getDrawing(db, sent.id, ada)).toBeDefined();
		expect(goneSources.recall(ADA.connectionId)).toBeUndefined();
	});

	it('is refused by the sync store from then on, as a source that has gone is', async () => {
		const db = await connected();
		await createDrawing(db, { ...ada, title: 'Unsent' });
		await detachConnection(db, { connectionId: ADA.connectionId });
		const store = createDexieSyncStore(db, ada);

		await expect(
			store.applyChanges({
				changes: [
					{
						kind: 'upsert-note',
						id: 'n1',
						path: 'back.svg',
						content: 'x\n',
						remote: {
							remoteId: 'r:back',
							path: 'back.svg',
							kind: 'file',
							version: 'v1',
							modifiedAt: '2026-01-01T00:00:00.000Z',
							size: 2,
						},
						syncedHash: 'hash',
					},
				],
				cursor: 'cursor-2',
			})
		).rejects.toThrow(UnboundConnectionError);

		expect((await db.syncState.get(ADA.connectionId))?.cursor).toBeUndefined();
		expect(await pathsUnder(db, ADA.connectionId)).toEqual(['unsent.svg']);
	});

	it('is listed for what it is, and what it holds counted apart', async () => {
		const db = await connected();
		await bindConnection(db, BOB);
		await createFolder(db, 'New', ada);
		await createDrawing(db, { ...ada, folderPath: 'New', title: 'One' });
		await createDrawing(db, { ...ada, title: 'Two' });
		await detachConnection(db, { connectionId: ADA.connectionId });

		expect(await connectedSources(db)).toEqual([
			{
				connectionId: ADA.connectionId,
				provider: 'dropbox',
				accountId: 'dbid:ada',
				displayName: 'ada@example.com',
				active: false,
				detached: true,
			},
			{
				connectionId: BOB.connectionId,
				provider: 'dropbox',
				accountId: 'dbid:bob',
				boundAt: expect.any(Number) as number,
				active: true,
			},
		]);
		expect(countOf(await unsyncedIn(db, ADA.connectionId))).toBe(2);
	});

	it('is listed without a read of its drawings, which every sync run would repeat', async () => {
		const db = await connected();
		await bindConnection(db, BOB);
		await createDrawing(db, { ...ada, title: 'One' });
		await createDrawing(db, { ...ada, title: 'Two' });
		await detachConnection(db, { connectionId: ADA.connectionId });
		const read: string[] = [];
		const reading = (drawing: DrawingRecord) => {
			read.push(drawing.connectionId);
			return drawing;
		};
		db.drawings.hook('reading', reading);
		try {
			expect((await connectedSources(db)).map((source) => source.connectionId)).toContain(
				ADA.connectionId
			);
		} finally {
			db.drawings.hook('reading').unsubscribe(reading);
		}

		expect(read).toEqual([]);
	});
});

describe('discarding what a detached source holds', () => {
	const detachedWith = async (titles: readonly string[]) => {
		const db = await connected();
		await pushed(db, 'sent.svg');
		const drawings = await titles.reduce<Promise<DrawingRecord[]>>(
			async (sofar, title) => [...(await sofar), await createDrawing(db, { ...ada, title })],
			Promise.resolve([])
		);
		await detachConnection(db, { connectionId: ADA.connectionId });
		return { db, drawings };
	};

	it('takes everything, the source included, when all of it was shown', async () => {
		const { db, drawings } = await detachedWith(['One', 'Two']);
		await createFolder(db, 'Empty', ada);

		const seen = await shownNow(db);
		const outcome = await releaseConnection(db, {
			connectionId: ADA.connectionId,
			unsynced: 'discard',
			seen,
		});

		expect(outcome).toBe('released');
		expect(await db.drawings.count()).toBe(0);
		expect(await db.folders.count()).toBe(0);
		expect(await db.opQueue.count()).toBe(0);
		expect(await db.syncState.count()).toBe(0);
		expect(await db.prefs.get(ACTIVE_CONNECTION_KEY)).toBeUndefined();
		expect(drawings).toHaveLength(2);
	});

	it('never reaches text the user was not shown: it is kept, and the source stays', async () => {
		const { db, drawings } = await detachedWith(['One', 'Two']);
		const seen = await shownNow(db);
		await createFolder(db, 'Late', ada);
		const late = await createDrawing(db, { ...ada, folderPath: 'Late', title: 'Typed since' });
		await saveDrawing(db, drawings[0]!.id, svgOf('# One\n\nan hour of work\n'), ada);

		const outcome = await releaseConnection(db, {
			connectionId: ADA.connectionId,
			unsynced: 'discard',
			seen,
		});

		expect(outcome).toBe('detached');
		expect(await pathsUnder(db, ADA.connectionId)).toEqual(
			[late.path, drawings[0]!.path].sort()
		);
		expect((await db.drawings.get([ADA.connectionId, drawings[0]!.id]))?.text).toContain(
			'# One\n\nan hour of work\n'
		);
		expect(await db.drawings.get([ADA.connectionId, drawings[1]!.id])).toBeUndefined();
		expect(await foldersUnder(db, ADA.connectionId)).toEqual(['Late']);
		expect(await opsUnder(db, ADA.connectionId)).toEqual(
			expect.arrayContaining([
				'mkdir Late',
				`write ${late.path}`,
				`write ${drawings[0]!.path}`,
			])
		);
		expect((await db.syncState.get(ADA.connectionId))?.detached).toBeDefined();
	});

	it('discards nothing at all when nothing was shown', async () => {
		const { db, drawings } = await detachedWith(['One']);

		const outcome = await releaseConnection(db, {
			connectionId: ADA.connectionId,
			unsynced: 'discard',
			seen: NOTHING_SEEN,
		});

		expect(outcome).toBe('detached');
		expect(await db.drawings.get([ADA.connectionId, drawings[0]!.id])).toEqual(drawings[0]);
	});

	it('refuses a source that has been connected again meanwhile', async () => {
		const { db, drawings } = await detachedWith(['One']);
		const seen = await shownNow(db);
		await holdCredential(db, ADA.connectionId);
		await bindConnection(db, ADA);
		const state = await db.syncState.get(ADA.connectionId);

		const outcome = await releaseConnection(db, {
			connectionId: ADA.connectionId,
			unsynced: 'discard',
			seen,
		});

		expect(outcome).toBe('reconnected');
		expect(await db.drawings.get([ADA.connectionId, drawings[0]!.id])).toEqual(drawings[0]);
		expect(await db.syncState.get(ADA.connectionId)).toEqual(state);
		expect(await credentialFor(db, ADA.connectionId)).toBeDefined();
	});

	it('leaves every other source exactly as it was', async () => {
		const { db, drawings } = await detachedWith(['One']);
		await bindConnection(db, BOB);
		const his = await createDrawing(db, { connectionId: BOB.connectionId, title: 'His' });
		await db.drawings.add({
			...drawings[0]!,
			connectionId: BOB.connectionId,
			path: 'copy.svg',
		});

		await releaseConnection(db, {
			connectionId: ADA.connectionId,
			unsynced: 'discard',
			seen: await shownNow(db),
		});

		expect(await pathsUnder(db, BOB.connectionId)).toEqual(['copy.svg', his.path].sort());
		expect(await db.syncState.get(BOB.connectionId)).toBeDefined();
		expect(await opsUnder(db, BOB.connectionId)).toEqual([`write ${his.path}`]);
	});
});

describe('connecting again after a source was detached', () => {
	const detached = async () => {
		const db = await connected();
		await pushed(db, 'sent.svg');
		const edited = await pushed(db, 'Work/edited.svg');
		await saveDrawing(db, edited.id, svgOf('# edited\n\nmore\n'), ada);
		const fresh = await createDrawing(db, { ...ada, title: 'Fresh' });
		await detachConnection(db, { connectionId: ADA.connectionId });
		const ops = await opsUnder(db, ADA.connectionId);
		return { db, edited, fresh, ops };
	};

	it('under the same connection id: live again where it stands, and unverified', async () => {
		const { db, edited, fresh, ops } = await detached();
		const clientId = (await db.syncState.get(ADA.connectionId))?.clientId;

		await bindConnection(db, ADA);

		const state = await db.syncState.get(ADA.connectionId);
		expect(state?.detached).toBeUndefined();
		expect(state?.resumeUnverified).toBe(true);
		expect(state?.cursor).toBeUndefined();
		expect(state).toMatchObject({ displayName: 'ada@example.com', clientId });
		expect(await db.drawings.get([ADA.connectionId, edited.id])).toMatchObject({
			remoteId: edited.remoteId,
			remoteVersion: 'v1',
			dirty: 1,
		});
		expect(await db.drawings.get([ADA.connectionId, fresh.id])).toBeDefined();
		expect(await opsUnder(db, ADA.connectionId)).toEqual(ops);
		expect(await activeConnectionId(db)).toBe(ADA.connectionId);
	});

	it('under the same id with nothing linked: nothing to verify', async () => {
		const db = await connected();
		const fresh = await createDrawing(db, { ...ada, title: 'Fresh' });
		await db.opQueue.clear();
		await detachConnection(db, { connectionId: ADA.connectionId });

		await bindConnection(db, ADA);

		expect((await db.syncState.get(ADA.connectionId))?.resumeUnverified).toBeUndefined();
		expect(await opsUnder(db, ADA.connectionId)).toEqual([`write ${fresh.path}`]);
	});

	it('under a new id for the same account: the rows go home, and the old source goes', async () => {
		const { db, edited, fresh, ops } = await detached();

		await bindConnection(db, { ...ADA, connectionId: 'c-ada-2' });

		expect(await db.syncState.get(ADA.connectionId)).toBeUndefined();
		expect(await pathsUnder(db, ADA.connectionId)).toEqual([]);
		expect(await foldersUnder(db, ADA.connectionId)).toEqual([]);
		expect(await opsUnder(db, ADA.connectionId)).toEqual([]);
		expect(await db.drawings.get(['c-ada-2', edited.id])).toMatchObject({
			remoteId: edited.remoteId,
			remoteVersion: 'v1',
			dirty: 1,
			path: 'Work/edited.svg',
		});
		expect(await db.drawings.get(['c-ada-2', fresh.id])).toBeDefined();
		expect(await foldersUnder(db, 'c-ada-2')).toEqual(['Work']);
		expect(await opsUnder(db, 'c-ada-2')).toEqual(ops);
		const state = await db.syncState.get('c-ada-2');
		expect(state?.resumeUnverified).toBe(true);
		expect(state?.detached).toBeUndefined();
		expect(await activeConnectionId(db)).toBe('c-ada-2');
	});

	it('into the same account already live under another id: its rows yield to the pulled ones', async () => {
		const db = await connected();
		const edited = await pushed(db, 'edited.svg');
		await saveDrawing(db, edited.id, svgOf('# edited\n\nmine, here\n'), ada);
		const renamed = await pushed(db, 'renamed.svg');
		await db.opQueue.add({
			...ada,
			op: 'move',
			drawingId: renamed.id,
			path: 'renamed.svg',
			targetPath: 'moved.svg',
			attempts: 0,
			queuedAt: 0,
		});
		await db.drawings.update([ADA.connectionId, renamed.id], { path: 'moved.svg' });
		const doomed = await pushed(db, 'doomed.svg');
		await deleteDrawing(db, doomed.id, ada);
		await detachConnection(db, { connectionId: ADA.connectionId });
		const AGAIN = { ...ADA, connectionId: 'c-ada-2' };
		await db.syncState.put({ ...AGAIN, clientId: 'client', cursor: 'cursor-2' });
		const later = async (drawing: DrawingRecord, path: string): Promise<DrawingRecord> => {
			const row: DrawingRecord = {
				...drawing,
				connectionId: AGAIN.connectionId,
				path,
				text: svgOf(`# ${path}\n\nchanged there\n`, drawing.id),
				dirty: 0,
				deletedLocally: 0,
				remoteVersion: 'v2',
			};
			await db.drawings.put(row);
			return row;
		};
		const theirs = {
			edited: await later(edited, 'edited.svg'),
			renamed: await later(renamed, 'renamed.svg'),
			doomed: await later(doomed, 'doomed.svg'),
		};

		await bindConnection(db, AGAIN);

		expect(await db.drawings.get([AGAIN.connectionId, edited.id])).toEqual(theirs.edited);
		expect(await db.drawings.get([AGAIN.connectionId, renamed.id])).toEqual(theirs.renamed);
		expect(await db.drawings.get([AGAIN.connectionId, doomed.id])).toEqual(theirs.doomed);
		const rows = await db.drawings.where('connectionId').equals(AGAIN.connectionId).toArray();
		const copy = rows.find((drawing) => drawing.text.includes('# edited\n\nmine, here\n'));
		expect(copy).toMatchObject({ dirty: 1, deletedLocally: 0 });
		expect(copy?.id).not.toBe(edited.id);
		expect(copy?.remoteId).toBeUndefined();
		expect(copy?.path).toMatch(/^edited \(conflict .*\)\.svg$/);
		expect(await movedRows.whereNow(db, edited)).toEqual([AGAIN.connectionId, copy?.id]);
		expect(rows).toHaveLength(4);
		expect(await opsUnder(db, AGAIN.connectionId)).toEqual([`write ${copy?.path ?? ''}`]);
		expect(await movedRows.whereNow(db, renamed)).toEqual([AGAIN.connectionId, renamed.id]);
		expect(await movedRows.whereNow(db, doomed)).toEqual([AGAIN.connectionId, doomed.id]);
		expect(await db.syncState.get(ADA.connectionId)).toBeUndefined();
	});

	it('another account absorbs nothing: the detached source stays exactly as it is', async () => {
		const { db, ops } = await detached();
		const before = {
			drawings: await db.drawings.where('connectionId').equals(ADA.connectionId).toArray(),
			folders: await db.folders.where('connectionId').equals(ADA.connectionId).toArray(),
			state: await db.syncState.get(ADA.connectionId),
		};

		await bindConnection(db, BOB);

		expect(await db.drawings.where('connectionId').equals(ADA.connectionId).toArray()).toEqual(
			before.drawings
		);
		expect(await db.folders.where('connectionId').equals(ADA.connectionId).toArray()).toEqual(
			before.folders
		);
		expect(await db.syncState.get(ADA.connectionId)).toEqual(before.state);
		expect(await opsUnder(db, ADA.connectionId)).toEqual(ops);
		expect(await pathsUnder(db, BOB.connectionId)).toEqual([]);
		expect(await opsUnder(db, BOB.connectionId)).toEqual([]);
		expect((await db.syncState.get(BOB.connectionId))?.resumeUnverified).toBeUndefined();
		expect(await activeConnectionId(db)).toBe(BOB.connectionId);
		expect((await connectedSources(db)).map((source) => source.connectionId)).toEqual([
			ADA.connectionId,
			BOB.connectionId,
		]);
	});

	it('nor does an account the server does not name', async () => {
		const { db } = await detached();

		await bindConnection(db, { connectionId: 'c-unnamed', provider: 'dropbox' });

		expect(await db.syncState.get(ADA.connectionId)).toMatchObject({
			detached: { reason: 'revoked' },
		});
		expect(await pathsUnder(db, 'c-unnamed')).toEqual([]);
	});
});
