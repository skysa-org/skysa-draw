import { conflictPath, readDrawingTitle, withDrawingId, withDrawingTitle } from '@skysa/draw-core';
import { basename, conflictStamp, parentPath } from '@skysa/storage';

import { t } from '../i18n/t.js';
import type { DrawDatabase, DrawingRecord } from '../store/db.js';
import { createDrawing, saveDrawing } from '../store/drawings.js';
import type { SourceIdentity } from '../store/goneSources.js';
import type { EditorDocument } from './document/model.js';

export type KeptCopy = Readonly<{ id: string; title: string }>;

/** What the editor still takes in while `copyId` is written, into it too. */
export const keepUp = async (
	db: DrawDatabase,
	document: EditorDocument,
	copyId: string,
	copyText: (text: string) => string,
	written: string,
	connectionId: string
): Promise<void> => {
	await document.settle();
	const text = document.text();
	if (text === written) return;
	await saveDrawing(db, copyId, copyText(text), { connectionId });
	await keepUp(db, document, copyId, copyText, text, connectionId);
};

/**
 * The conflict rule on the device (docs/ARCHITECTURE.md §7): what the editor
 * holds as a drawing of its own beside `row`, which keeps what it has.
 */
export const copyBeside = async (
	db: DrawDatabase,
	document: EditorDocument,
	row: DrawingRecord,
	whose?: Partial<SourceIdentity>
): Promise<KeptCopy> => {
	const text = document.text();
	const at = new Date();
	const copyId = crypto.randomUUID();
	const title = t('editor.conflictTitle', {
		title: readDrawingTitle(text) ?? row.title,
		stamp: conflictStamp(at),
	});
	const copyText = (from: string) => withDrawingId(withDrawingTitle(from, title), copyId);
	await createDrawing(db, {
		id: copyId,
		title,
		text: copyText(text),
		folderPath: parentPath(row.path),
		connectionId: row.connectionId,
		filename: (names) => basename(conflictPath(row.path, at, names)),
		whose,
	});
	await keepUp(db, document, copyId, copyText, text, row.connectionId);
	return { id: copyId, title };
};

/**
 * What the editor holds into `row`, which is not the row it opened: over the
 * text the editor had last, or beside it where `row` has been changed since.
 */
export const landIn = async (
	db: DrawDatabase,
	document: EditorDocument,
	row: DrawingRecord,
	expected: readonly string[]
): Promise<void> => {
	const text = withDrawingId(document.text(), row.id);
	const { connectionId } = row;
	const outcome = await saveDrawing(db, row.id, text, { expected, connectionId });
	if (outcome === 'changed') {
		await copyBeside(db, document, row);
		return;
	}
	await document.settle();
	if (withDrawingId(document.text(), row.id) !== text) await landIn(db, document, row, [text]);
};
