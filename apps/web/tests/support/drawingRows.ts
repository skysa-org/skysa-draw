import { isDrawingText, readDrawingId, withDrawingId } from '@skysa/draw-core';
import { basename, contentHash, parentPath, ROOT } from '@skysa/storage';
import type { NewSyncOp } from '@skysa/sync';
import Dexie from 'dexie';

import {
	activeConnectionId,
	type DrawDatabase,
	type DrawingRecord,
	type FileRecord,
	type FolderRecord,
} from '../../src/store/db.js';
import { drawingRecordFromFile } from '../../src/store/drawings.js';
import { foldersOf } from '../../src/store/folders.js';
import { queueUpload, queueWrite } from '../../src/store/queue.js';
import { rowsOf } from '../../src/store/rows.js';
import { isLive } from '../../src/store/rowStates.js';

/**
 * A drawing's row by its id alone, for tests that hold one database and never two
 * drawings of one id. The app cannot ask this way: a drawing is keyed by its
 * connection and its id, and a test that moves rows between connections would
 * otherwise have to know where each had got to before it could look.
 */
export const drawingById = (db: DrawDatabase, id: string): Promise<DrawingRecord | undefined> =>
	db.drawings.where('id').equals(id).first();

export const updateDrawing = async (
	db: DrawDatabase,
	id: string,
	changes: Partial<DrawingRecord>
): Promise<void> => {
	await db.drawings.where('id').equals(id).modify(changes);
};

/**
 * An op the kit hands a test (`NewSyncOp`) as this app's queue holds it: its
 * `noteId` is the row's `drawingId` (`QueuedOp`).
 */
export const queuedRow = ({ noteId, ...op }: NewSyncOp & { noteId?: string }) =>
	noteId === undefined ? op : { ...op, drawingId: noteId };

/**
 * A change to a drawing's text made the way an app that queues writes lazily
 * makes one, with its write queued lazy. This app makes none (the kit's
 * docs/ARCHITECTURE.md §7, "When a push goes").
 */
export const lazily = (db: DrawDatabase, id: string, text: string): Promise<DrawingRecord> =>
	db.transaction('rw', db.drawings, db.opQueue, async () => {
		const drawing = await drawingById(db, id);
		if (drawing === undefined) throw new Error(`No drawing with id ${id}`);
		const file = withDrawingId(text, id);
		const row: DrawingRecord = {
			...drawing,
			text: file,
			dirty: 1,
			contentHash: await Dexie.waitFor(contentHash(file)),
		};
		await db.drawings.put(row);
		await queueWrite(db, row, undefined, 'lazy');
		return row;
	});

/** Text as character data: what would end it or start markup in it, escaped. */
const escaped = (text: string): string =>
	text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * A drawing's text for a test that only needs one drawing to differ from
 * another: an SVG whose description is `words`, escaped, with the id written
 * in where one is given. A file the engine can read as a drawing, as a note's
 * test would have used a line of text, whatever the words are: the kit's
 * suites hand it theirs (`written`), as core's tests do their `svg()`.
 */
export const svgOf = (words: string, id?: string): string => {
	const text = `<svg xmlns="http://www.w3.org/2000/svg"><desc>${escaped(words)}</desc></svg>\n`;
	return id === undefined ? text : withDrawingId(text, id);
};

/** A folder's row written straight to the table, given the device-local id and name every row has. */
export const folderOf = (row: Omit<FolderRecord, 'id' | 'name'>): FolderRecord => ({
	id: crypto.randomUUID(),
	name: basename(row.path),
	...row,
});

/**
 * A file read in from outside the sync, as skysa-notes' `importNoteFile` reads
 * one: a clean row, under the id the file names or a new one written into it,
 * with nothing queued. Text that is not an SVG is made one around it
 * (`svgOf`), so a test can still tell two files apart by their words.
 */
export const importedFile = async (
	db: DrawDatabase,
	input: Readonly<{
		connectionId?: string;
		path: string;
		source: string;
		id?: string;
		remoteId?: string;
		remoteVersion?: string;
	}>
): Promise<DrawingRecord> => {
	const connectionId = input.connectionId ?? (await activeConnectionId(db));
	const named = isDrawingText(input.source) ? readDrawingId(input.source) : undefined;
	const id = input.id ?? named ?? crypto.randomUUID();
	const source = isDrawingText(input.source)
		? withDrawingId(input.source, id)
		: svgOf(input.source, id);
	const row: DrawingRecord = {
		...drawingRecordFromFile({
			id,
			connectionId,
			path: input.path,
			source,
			hash: await contentHash(source),
			existing: await db.drawings.get([connectionId, id]),
			now: Date.now(),
		}),
		...(input.remoteId === undefined ? {} : { remoteId: input.remoteId }),
		...(input.remoteVersion === undefined ? {} : { remoteVersion: input.remoteVersion }),
	};
	await db.drawings.put(row);
	return row;
};

/**
 * A drawing as a pull leaves it: clean, with a file on the remote, and nothing
 * queued — in a folder, where it has one, that the pull named too.
 */
export const pushed = async (
	db: DrawDatabase,
	path: string,
	connectionId: string
): Promise<DrawingRecord> => {
	const folder = parentPath(path);
	if (folder !== ROOT) {
		await db.folders.put(
			folderOf({ connectionId, path: folder, remoteId: `f:${folder}`, createdAt: 0 })
		);
	}
	return importedFile(db, {
		connectionId,
		path,
		source: `# ${path}\n`,
		remoteId: `r:${connectionId}:${path}`,
		remoteVersion: 'v1',
	});
};

/** The paths of a connection's drawings, deleted ones included, in order. */
export const pathsUnder = async (db: DrawDatabase, connectionId: string) =>
	(await db.drawings.where('connectionId').equals(connectionId).toArray())
		.map((drawing) => drawing.path)
		.sort();

/** The paths of a connection's folders, in order. */
export const foldersUnder = async (db: DrawDatabase, connectionId: string) =>
	(await db.folders.where('connectionId').equals(connectionId).toArray())
		.map((folder) => folder.path)
		.sort();

/** A connection's queue, oldest first, each op as `<op> <path>`. */
export const opsUnder = async (db: DrawDatabase, connectionId: string) =>
	(await db.opQueue.where('connectionId').equals(connectionId).sortBy('seq')).map(
		(op) => `${op.op} ${op.targetPath ?? op.path}`
	);

/**
 * A file added beside the drawings here and not uploaded yet: its row, its
 * bytes held until they are up, and its upload queued. What adding an
 * attachment will do (docs/ARCHITECTURE.md §10).
 */
export const fileAdded = async (
	db: DrawDatabase,
	input: { connectionId: string; path: string; bytes: ArrayBuffer }
): Promise<FileRecord> => {
	const file: FileRecord = {
		connectionId: input.connectionId,
		id: crypto.randomUUID(),
		path: input.path,
		size: input.bytes.byteLength,
	};
	await db.transaction('rw', db.files, db.fileBytes, db.opQueue, async () => {
		await db.files.add(file);
		await db.fileBytes.add({
			connectionId: file.connectionId,
			id: file.id,
			bytes: input.bytes,
			pinned: 1,
			lastUsedAt: 0,
		});
		await queueUpload(db, file);
	});
	return file;
};

/**
 * A source's drawings, as skysa-notes' `listNotes` lists them for its tests:
 * the live ones unless deleted ones are asked for, in one folder where one is
 * named, the last made first.
 */
export const listDrawings = async (
	db: DrawDatabase,
	options: Readonly<{
		connectionId?: string;
		folderPath?: string;
		includeDeleted?: boolean;
	}> = {}
): Promise<DrawingRecord[]> => {
	const connectionId = options.connectionId ?? (await activeConnectionId(db));
	return (await rowsOf(db.drawings, connectionId).toArray())
		.filter((drawing) => options.includeDeleted === true || isLive(drawing))
		.filter(
			(drawing) =>
				options.folderPath === undefined || parentPath(drawing.path) === options.folderPath
		)
		.sort((a, b) => b.createdAt - a.createdAt || a.path.localeCompare(b.path));
};

/** A source's folders by path, as skysa-notes' `folderTree` names them. */
export const folderTree = async (
	db: DrawDatabase,
	options: Readonly<{ connectionId?: string }> = {}
): Promise<string[]> => (await foldersOf(db, options.connectionId)).map((folder) => folder.path);
