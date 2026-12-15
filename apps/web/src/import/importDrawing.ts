import { readDrawingId, readDrawingTitle, withDrawingId } from '@skysa/draw-core';

import { activeConnectionId, type DrawDatabase, type DrawingRecord } from '../store/db.js';
import { createDrawing } from '../store/drawings.js';
import {
	HEAD_BYTES,
	type ImportedText,
	type ImportFormat,
	type ImportInput,
	type ImportRefusal,
	refusalOf,
} from './formats.js';
import { drawingText, type ImportedDrawing, type ImportLoss } from './layers.js';
import { declaredType, stemOf } from './picture.js';
import { IMPORT_FORMATS } from './registry.js';

/**
 * A file opened as a drawing of its own (docs/ARCHITECTURE.md §7, "Import"):
 * the format its bytes are found to be (`IMPORT_FORMATS`) turns it into a
 * drawing, which is made in `folderPath` of the source showing, or of
 * `connectionId`, as any new drawing is, and owed a write. The file itself is
 * not kept: the drawing is what the app made of it.
 */

/**
 * The largest file opened, in bytes. A drawing is held whole in memory and in
 * the store, its pictures inline, so a file past this is refused rather than
 * left to run the page out of memory.
 */
export const IMPORT_MAX_BYTES = 200 * 1024 * 1024;

export type ImportOutcome =
	| Readonly<{
			made: DrawingRecord;
			format: ImportFormat['id'];
			/** What the file held that the drawing could not keep. */
			lost: readonly ImportLoss[];
	  }>
	| Readonly<{ refused: ImportRefusal | 'unknown-format'; format?: ImportFormat['id'] }>;

/** The format of `input`, the first in `formats` to say it is its. */
export const formatOf = (
	input: ImportInput,
	formats: readonly ImportFormat[] = IMPORT_FORMATS
): ImportFormat | undefined => {
	const head = input.bytes.subarray(0, HEAD_BYTES);
	const named = { name: input.name, stem: input.stem, declared: input.declared };
	return formats.find((format) => format.detects(head, named));
};

/**
 * The text, given a new id where the id it claims is one the source already
 * holds, live, deleted or with a delete still to push: a file imported twice,
 * or exported from the app and brought back, is a second drawing, as a file
 * that arrives from the provider with a taken id is.
 */
const ownedText = async (db: DrawDatabase, text: string, source: string): Promise<string> => {
	const claimed = readDrawingId(text);
	if (claimed === undefined) return text;
	const held =
		(await db.drawings.get([source, claimed])) !== undefined ||
		(await db.opQueue
			.where('drawingId')
			.equals(claimed)
			.filter((op) => op.connectionId === source)
			.count()) > 0;
	return held ? withDrawingId(text, crypto.randomUUID()) : text;
};

const isText = (result: ImportedDrawing | ImportedText): result is ImportedText => 'text' in result;

export const importDrawing = async (
	db: DrawDatabase,
	file: Blob,
	{
		folderPath,
		connectionId,
		formats = IMPORT_FORMATS,
	}: Readonly<{
		folderPath?: string;
		connectionId?: string;
		/** The formats asked, in order: the app's own, but in a test. */
		formats?: readonly ImportFormat[];
	}> = {}
): Promise<ImportOutcome> => {
	if (file.size > IMPORT_MAX_BYTES) return { refused: 'too-large' };
	const bytes = await file.arrayBuffer().then(
		(buffer) => new Uint8Array(buffer),
		() => undefined
	);
	if (bytes === undefined) return { refused: 'unreadable' };
	const stem = stemOf(file);
	const input: ImportInput = {
		bytes,
		name: file instanceof File ? file.name : undefined,
		stem,
		declared: declaredType(file),
	};
	const format = formatOf(input, formats);
	if (format === undefined) return { refused: 'unknown-format' };
	try {
		const result = await (await format.load())(input);
		const source = connectionId ?? (await activeConnectionId(db));
		const text = isText(result)
			? await ownedText(db, result.text, source)
			: drawingText(result, result.title ?? stem);
		// The title the file gives, as a new drawing's is, or else the file's name.
		const title = readDrawingTitle(text) ?? stem;
		const made = await createDrawing(db, {
			text,
			...(title === undefined ? {} : { title }),
			...(folderPath === undefined ? {} : { folderPath }),
			connectionId: source,
		});
		return { made, format: format.id, lost: result.lost ?? [] };
	} catch (error) {
		return { refused: refusalOf(error), format: format.id };
	}
};
