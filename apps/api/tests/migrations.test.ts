import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const API = join(dirname(fileURLToPath(import.meta.url)), '..');

const FOLDER = resolve(
	API,
	/^migrations_dir = "([^"]+)"$/mu.exec(readFileSync(join(API, 'wrangler.toml'), 'utf8'))?.[1] ??
		''
);

const MIGRATIONS = existsSync(FOLDER)
	? readdirSync(FOLDER)
			.filter((name) => name.endsWith('.sql'))
			.sort()
	: [];

const NAMES_WRANGLER_RECORDED = [
	'0000_init.sql',
	'0001_connection_per_provider.sql',
	'0002_connection_account_id.sql',
	'0003_one_user_per_account.sql',
	'0004_per_connection_credentials.sql',
	'0005_drop_user_connections.sql',
	'0006_grant_device.sql',
	'0007_drop_sign_in_tables.sql',
];

const MIGRATION_OF_0_1_0 = join(API, 'tests', 'fixtures', '0.1.0-0000_init.sql');

const RESET =
	/### A database from 0\.1\.0[\s\S]*?--command "([^"]+)"/u.exec(
		readFileSync(join(API, '..', '..', 'docs', 'self-hosting.md'), 'utf8')
	)?.[1] ?? '';

const database = (): DatabaseSync => {
	const db = new DatabaseSync(':memory:');
	db.exec('PRAGMA foreign_keys = ON;');
	return db;
};

const applyAsWrangler = (db: DatabaseSync, file: string): void => {
	db.exec('BEGIN;');
	try {
		db.exec(readFileSync(file, 'utf8'));
		db.exec('COMMIT;');
	} catch (error) {
		db.exec('ROLLBACK;');
		throw error;
	}
};

const applyAll = (db: DatabaseSync): DatabaseSync => {
	MIGRATIONS.forEach((name) => {
		applyAsWrangler(db, join(FOLDER, name));
	});
	return db;
};

const schemaOf = (db: DatabaseSync): unknown[] =>
	db
		.prepare(
			"SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name"
		)
		.all();

const tablesOf = (db: DatabaseSync): unknown[] =>
	db
		.prepare(
			"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
		)
		.all()
		.map((row) => row.name);

const fromOld = (): DatabaseSync => {
	const db = database();
	applyAsWrangler(db, MIGRATION_OF_0_1_0);
	db.exec(
		'CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);' +
			"INSERT INTO d1_migrations (name) VALUES ('0000_init.sql');" +
			"INSERT INTO storage_connections (id, provider, account_id, display_name, secret_ciphertext, secret_iv, secret_key_id, created_at) VALUES ('c1', 'dropbox', 'a1', 'Me', 'x', 'iv', 'k1', 0);" +
			"INSERT INTO grants (id, connection_id, secret_hash, created_at, last_used_at) VALUES ('g1', 'c1', 'h1', 0, 0);"
	);
	return db;
};

describe('the D1 migrations wrangler.toml applies', () => {
	it('are the kit’s, where it says', () => {
		expect(FOLDER).toMatch(/node_modules\/@skysa\/server\/migrations$/u);
		expect(existsSync(FOLDER)).toBe(true);
	});

	it('keep every name a database of this app has applied, in order', () => {
		expect(MIGRATIONS.slice(0, NAMES_WRANGLER_RECORDED.length)).toEqual(
			NAMES_WRANGLER_RECORDED
		);
	});

	it('make the two tables this app’s database has, and nothing else', () => {
		expect(tablesOf(applyAll(database()))).toEqual(['grants', 'storage_connections']);
	});

	describe('over a database 0.1.0 made', () => {
		it('fail at the kit’s second, so a database migrated as it is goes no further and keeps what it held', () => {
			const db = fromOld();
			expect(() => {
				applyAsWrangler(db, join(FOLDER, NAMES_WRANGLER_RECORDED[1] ?? ''));
			}).toThrow(/no such table: (main\.)?connections/u);
			expect(db.prepare('SELECT count(*) AS n FROM grants').get()).toEqual({ n: 1 });
		});

		it('apply whole after the reset self-hosting.md gives, making what they make of an empty database', () => {
			expect(RESET).toMatch(/DROP TABLE/u);
			const db = fromOld();
			db.exec(RESET);
			expect(tablesOf(db)).toEqual([]);
			applyAll(db);
			expect(schemaOf(db)).toEqual(schemaOf(applyAll(database())));
			expect(db.prepare('SELECT count(*) AS n FROM storage_connections').get()).toEqual({
				n: 0,
			});
		});

		it('take the reset twice, for an operator unsure the first went through', () => {
			const db = fromOld();
			db.exec(RESET);
			expect(() => {
				db.exec(RESET);
			}).not.toThrow();
		});
	});
});
