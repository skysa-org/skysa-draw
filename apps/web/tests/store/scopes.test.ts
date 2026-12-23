import { afterEach, describe, expect, it } from 'vitest';

import { createDatabase, type DrawDatabase } from '../../src/store/db.js';
import { sourceTables, writerTables } from '../../src/store/scopes.js';

const opened: DrawDatabase[] = [];

afterEach(async () => {
	await Promise.all(opened.splice(0).map((db) => db.delete()));
});

const fresh = async (): Promise<DrawDatabase> => {
	const db = createDatabase(`scopes-${crypto.randomUUID()}`);
	opened.push(db);
	await db.open();
	return db;
};

const names = (tables: readonly { name: string }[]): string[] =>
	tables.map((table) => table.name).sort();

describe('the scopes transactions share', () => {
	it('lets go of a source with every table that holds its rows', async () => {
		const db = await fresh();
		const bySource = db.tables
			.filter(({ schema }) =>
				[schema.primKey, ...schema.indexes].some((index) =>
					[index.keyPath].flat().includes('connectionId')
				)
			)
			.map((table) => table.name);
		const scope = names(sourceTables(db));

		expect(bySource.filter((name) => !scope.includes(name))).toEqual([]);
		expect(scope).toEqual(expect.arrayContaining(['credentials', 'prefs']));
	});

	it('widens each scope from the one before it', async () => {
		const db = await fresh();

		expect(names(sourceTables(db))).toEqual(expect.arrayContaining(names(writerTables(db))));
	});
});
