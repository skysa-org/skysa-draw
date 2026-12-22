import Dexie from 'dexie';
import { describe, expect, it, vi } from 'vitest';

import { bindConnection, detachConnection } from '../../src/store/connection.js';
import {
	createDatabase,
	type DrawDatabase,
	type DrawingKey,
	LOCAL_CONNECTION_ID,
} from '../../src/store/db.js';
import { createDrawing, deleteDrawing, getDrawing } from '../../src/store/drawings.js';
import { lastPlaceOf, movedRows, MOVES_KEPT_MS } from '../../src/store/movedRows.js';
import { undeleteDrawing } from '../../src/store/undelete.js';
import { createDexieSyncStore } from '../../src/sync/store.js';
import { deleteAfterTest, freshDatabase } from '../support/db.js';

const ADA = { connectionId: 'c-old', provider: 'dropbox', accountId: 'ada' } as const;
const AGAIN = { ...ADA, connectionId: 'c-new' } as const;

const otherTab = (db: DrawDatabase): DrawDatabase => {
	const other = createDatabase(db.name);
	deleteAfterTest(other);
	return other;
};

const detached = async () => {
	const db = freshDatabase();
	await db.syncState.put({
		...ADA,
		clientId: 'client',
		detached: { at: 1, reason: 'disconnected' },
	});
	const made = await createDrawing(db, { title: 'Plan', connectionId: ADA.connectionId });
	return { db, made };
};

const row = (connectionId: string, id = 'd') => ({ connectionId, id });

describe('movedRows', () => {
	it('tells a tab opened after the move where the row went', async () => {
		const { db, made } = await detached();
		await bindConnection(db, AGAIN);

		expect(await movedRows.whereNow(otherTab(db), made)).toEqual([AGAIN.connectionId, made.id]);
	});

	it('leaves no hint of a move rolled back', async () => {
		const { db, made } = await detached();
		await expect(
			db.transaction('rw', db.tables, async () => {
				await bindConnection(db, AGAIN);
				expect(await movedRows.whereNow(db, made)).toBeDefined();
				throw new Error('rolled back');
			})
		).rejects.toThrow('rolled back');

		expect(await movedRows.whereNow(otherTab(db), made)).toBeUndefined();
		expect(await getDrawing(db, made.id, ADA)).toBeDefined();
	});

	it('undoes, in the tab that deleted it, a delete moved with its source by another', async () => {
		const { db, made } = await detached();
		await db.drawings.update([ADA.connectionId, made.id], { remoteId: 'r-plan' });
		const before = await getDrawing(db, made.id, ADA);
		if (before === undefined) throw new Error('no row');
		await deleteDrawing(db, made.id, ADA);
		await bindConnection(otherTab(db), AGAIN);

		const back = await undeleteDrawing(db, before);

		expect(back).toMatchObject({ connectionId: AGAIN.connectionId, deletedLocally: 0 });
		expect(await db.drawings.count()).toBe(1);
	});

	it('follows a row through every move, and stops where it came back', async () => {
		const db = freshDatabase();
		await movedRows.record(db, [{ from: row('a'), to: row('b') }]);
		await movedRows.record(db, [{ from: row('b'), to: row('c', 'fresh') }]);
		expect(await movedRows.whereNow(db, row('a'))).toEqual(['c', 'fresh']);

		await movedRows.record(db, [{ from: row('c', 'fresh'), to: row('a') }]);
		expect(await movedRows.whereNow(db, row('b'))).toEqual(['a', 'd']);
		expect(await movedRows.whereNow(db, row('a'))).toBeUndefined();
	});

	it('forgets the moves long past as another is recorded, and leaves every other pref', async () => {
		const db = freshDatabase();
		await db.prefs.put({ key: 'theme', value: 'dark' });
		await movedRows.record(db, [{ from: row('a'), to: row('b') }], () => 0);
		await movedRows.record(db, [{ from: row('m'), to: row('n') }], () => MOVES_KEPT_MS);
		expect(await movedRows.whereNow(db, row('a'))).toEqual(['b', 'd']);

		await movedRows.record(db, [{ from: row('x'), to: row('y') }], () => MOVES_KEPT_MS + 1);

		expect(await movedRows.whereNow(db, row('a'))).toBeUndefined();
		expect(await movedRows.whereNow(db, row('m'))).toEqual(['n', 'd']);
		expect(await db.prefs.get('theme')).toEqual({ key: 'theme', value: 'dark' });
	});

	it('names no source that has gone from the device since', async () => {
		const db = freshDatabase();
		await movedRows.record(db, [{ from: row(LOCAL_CONNECTION_ID), to: row('gone') }]);

		expect(await lastPlaceOf(db, row(LOCAL_CONNECTION_ID))).toEqual({
			moved: undefined,
			connectionId: LOCAL_CONNECTION_ID,
		});
	});

	const inBoth = async () => {
		const db = freshDatabase();
		await db.syncState.put({ ...AGAIN, clientId: 'client' });
		const made = await createDrawing(db, {
			title: 'Plan',
			connectionId: LOCAL_CONNECTION_ID,
		});
		await db.drawings.add({ ...made, connectionId: AGAIN.connectionId });
		await movedRows.record(db, [{ from: made, to: row(AGAIN.connectionId, made.id) }]);
		return { db, made };
	};

	it('is not followed from a drawing still there, or deleted there', async () => {
		const { db, made } = await inBoth();
		const stays = { moved: undefined, connectionId: LOCAL_CONNECTION_ID };
		expect(await lastPlaceOf(db, made)).toEqual(stays);

		await deleteDrawing(db, made.id, { connectionId: LOCAL_CONNECTION_ID });
		expect(await lastPlaceOf(db, made)).toEqual(stays);
	});

	it('undoes a delete in the row deleted, not in one that moved from there before', async () => {
		const { db, made } = await inBoth();
		await deleteDrawing(db, made.id, { connectionId: LOCAL_CONNECTION_ID });

		const back = await undeleteDrawing(db, made);

		expect(back.connectionId).toBe(LOCAL_CONNECTION_ID);
		expect((await db.drawings.toArray()).map((each) => each.deletedLocally)).toEqual([0, 0]);
	});

	it('is forgotten where a drawing is made at the key it left, brought in, pulled or brought back', async () => {
		const { db, made } = await inBoth();
		const record = async () => {
			await db.drawings.delete([LOCAL_CONNECTION_ID, made.id]);
			await movedRows.record(db, [
				{ from: made, to: row(AGAIN.connectionId, made.id) },
				{ from: row(AGAIN.connectionId, 'pulled'), to: row('elsewhere') },
			]);
		};
		await record();
		await createDrawing(db, { text: made.text, connectionId: LOCAL_CONNECTION_ID });
		expect(await movedRows.whereNow(db, made)).toBeUndefined();

		await record();
		await db.drawings.delete([AGAIN.connectionId, made.id]);
		await undeleteDrawing(db, made);
		expect(await movedRows.whereNow(db, made)).toBeUndefined();

		await record();
		await createDexieSyncStore(db, { connectionId: AGAIN.connectionId }).applyChanges({
			changes: [
				{
					kind: 'upsert-note',
					id: 'pulled',
					path: 'pulled.svg',
					content: made.text,
					syncedHash: 'hash',
					remote: {
						remoteId: 'r',
						path: 'pulled.svg',
						kind: 'file',
						version: 'v',
						modifiedAt: '2026-01-01T00:00:00.000Z',
						size: 1,
					},
				},
			],
		});
		expect(await movedRows.whereNow(db, row(AGAIN.connectionId, 'pulled'))).toBeUndefined();
	});

	it('is read whole, with a second move made meanwhile seen after it or not at all', async () => {
		const { db, made } = await detached();
		await bindConnection(db, AGAIN);
		const other = otherTab(db);
		const again = async () => {
			await detachConnection(other, { connectionId: AGAIN.connectionId });
			await bindConnection(other, { ...ADA, connectionId: 'c-third' });
		};
		const get = db.drawings.get.bind(db.drawings);
		const second: { move: Promise<void> | undefined } = { move: undefined };
		vi.spyOn(db.drawings, 'get').mockImplementation(((key: DrawingKey) => {
			if (key[0] !== AGAIN.connectionId || second.move !== undefined) return get(key);
			second.move = Dexie.ignoreTransaction(again);
			const waited = new Promise((resolve) => setTimeout(resolve, 300));
			return Dexie.Promise.resolve(
				Dexie.waitFor(Promise.race([second.move, waited])).then(() => get(key))
			);
		}) as typeof db.drawings.get);

		const place = await lastPlaceOf(db, made);

		expect(place.moved?.id).toBe(made.id);
		await second.move;
		vi.restoreAllMocks();
		expect((await lastPlaceOf(db, made)).connectionId).toBe('c-third');
	});

	it('puts writing whose source goes before it is written back in the one it was made in', async () => {
		const db = freshDatabase();
		const { connectionId } = await createDrawing(db, {
			title: 'Kept',
			connectionId: 'gone',
			madeIn: { ...ADA, clientId: 'client' },
		});

		expect(connectionId).toBe(ADA.connectionId);
		expect(await db.syncState.toArray()).toMatchObject([
			{ ...ADA, detached: { reason: 'interrupted' } },
		]);
	});
});
