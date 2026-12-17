import { readDrawingId, readDrawingTitle, withDrawingId } from '@skysa/draw-core';

import { t } from '../i18n/t.js';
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
import {
	drawingText,
	type ImportedDrawing,
	type ImportedDrawings,
	type ImportLoss,
} from './layers.js';
import { declaredType, stemOf } from './picture.js';
import { IMPORT_FORMATS } from './registry.js';

/**
 * The largest file opened, in bytes. A drawing is held whole in memory and in
 * the store, its pictures inline, so a file past this is refused rather than
 * left to run the page out of memory.
 */
export const IMPORT_MAX_BYTES = 200 * 1024 * 1024;

type ImportMade = Readonly<{ made: DrawingRecord; lost: readonly ImportLoss[] }>;

export type ImportOutcome =
	| (ImportMade &
			Readonly<{
				format: ImportFormat['id'];
				/** The drawings made after the first, where the file is several: its other artboards, in its order. */
				more: readonly ImportMade[];
			}>)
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

const isText = (
	result: ImportedDrawing | ImportedDrawings | ImportedText
): result is ImportedText => 'text' in result;

const titleOf = (drawing: ImportedDrawing, stem: string | undefined): string | undefined => {
	const title = drawing.title ?? stem;
	const { artboard } = drawing;
	if (artboard === undefined) return title;
	const name =
		artboard.name === undefined || artboard.name.trim() === ''
			? t('importing.artboardNumber', { number: artboard.number })
			: artboard.name.trim();
	return title === undefined ? name : t('importing.artboardTitle', { title, artboard: name });
};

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
		const make = async (
			text: string,
			lost: readonly ImportLoss[] | undefined
		): Promise<ImportMade> => {
			const title = readDrawingTitle(text) ?? stem;
			const made = await createDrawing(db, {
				text,
				...(title === undefined ? {} : { title }),
				...(folderPath === undefined ? {} : { folderPath }),
				connectionId: source,
			});
			return { made, lost: lost ?? [] };
		};
		if (isText(result)) {
			const made = await make(await ownedText(db, result.text, source), result.lost);
			return { ...made, format: format.id, more: [] };
		}
		const [first, ...rest] = 'drawings' in result ? result.drawings : [result];
		const texts = [first, ...rest].map(
			(drawing) => [drawingText(drawing, titleOf(drawing, stem)), drawing.lost] as const
		);
		const tried = await texts.reduce<
			Promise<Readonly<{ made: readonly ImportMade[]; failed?: unknown }>>
		>(
			async (sofar, [text, lost]) => {
				const done = await sofar;
				if (done.failed !== undefined) return done;
				return make(text, lost).then(
					(made) => ({ made: [...done.made, made] }),
					(error: unknown) => ({ made: done.made, failed: error ?? 'failed' })
				);
			},
			Promise.resolve({ made: [] })
		);
		const [opened, ...more] = tried.made;
		if (opened === undefined) throw tried.failed;
		const lost: readonly ImportLoss[] =
			tried.failed === undefined ? opened.lost : [...opened.lost, 'drawingsNotMade'];
		return { ...opened, lost, format: format.id, more };
	} catch (error) {
		return { refused: refusalOf(error), format: format.id };
	}
};
