import { describe, expect, it } from 'vitest';

import { bindConnection } from '../../src/store/connection.js';
import { createDatabase, type DrawDatabase, LOCAL_CONNECTION_ID } from '../../src/store/db.js';
import { createDrawing, deleteDrawing, getDrawing } from '../../src/store/drawings.js';
import { lastPlaceOf, movedRows, MOVES_KEPT_MS } from '../../src/store/movedRows.js';
import { undeleteDrawing } from '../../src/store/undelete.js';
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
});
