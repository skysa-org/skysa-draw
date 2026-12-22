import { conflictPath, readDrawingTitle, withDrawingId, withDrawingTitle } from '@skysa/draw-core';
import { basename, cell, conflictStamp, parentPath } from '@skysa/storage';

import { t } from '../i18n/t.js';
import {
	activeConnectionId,
	type DrawDatabase,
	type DrawingRecord,
	drawingRef,
} from '../store/db.js';
import type { MadeIn } from '../store/detached.js';
import { createDrawing, getDrawing, saveDrawing } from '../store/drawings.js';
import { identityOf } from '../store/goneSources.js';
import { type LastPlace, lastPlaceOf } from '../store/movedRows.js';
import { isLive } from '../store/rowStates.js';
import type { EditorDocument } from './document/model.js';

export type KeptCopy = Readonly<{ id: string; title: string; connectionId: string }>;

type Kept = KeptCopy & Readonly<{ as: (text: string) => string; written: string }>;

/** Where kept edits are by now, and whether the source they are in is the one showing. */
export type KeptAt = KeptCopy & Readonly<{ showing: boolean }>;

interface Session {
	readonly expected: () => readonly string[];
	readonly landed: (text: string) => void;
}

export interface EditKeeper {
	/** Learn whose the source is, as it is told now, while it is still on the device. */
	readonly learnSource: () => void;
	/** The editor has another text open: what was kept for the last one is done with. */
	readonly forget: () => void;
	/**
	 * Whether anything of the text open has been written outside its own row.
	 * What the document says then is owed there, an undo back to what the row
	 * had among it.
	 */
	readonly hasWritten: () => boolean;
	/**
	 * The conflict rule on the device (docs/ARCHITECTURE.md §7): what the editor
	 * holds as a drawing of its own beside `row`, which keeps what it has.
	 */
	readonly copyBeside: (document: EditorDocument, row: DrawingRecord) => Promise<KeptCopy>;
	/** Where `copy` is by now: it may have moved with its source since it was kept. */
	readonly whereIs: (copy: KeptCopy) => Promise<KeptAt>;
	/**
	 * What the editor holds, where `row`, its drawing's, has gone: into the row
	 * it became, or beside that where it has been changed since, or a new
	 * drawing in the source it was last in. Asked again, it goes on with the same.
	 */
	readonly place: (
		document: EditorDocument,
		row: DrawingRecord,
		last: LastPlace
	) => Promise<KeptAt>;
}

/**
 * Keeps the edits an editor's session holds as its row changes or goes. A copy
 * the store took only in part is remembered, and gone on with the next time,
 * so that trying again leaves one.
 * `expected` is what the editor's saves are made against, and `landed` hears
 * what the row the drawing became took of the editor's.
 */
export const createEditKeeper = (
	db: DrawDatabase,
	source: string,
	{ expected, landed }: Session
): EditKeeper => {
	const madeIn = cell<MadeIn>({ connectionId: source });
	const partial = cell<Kept | undefined>(undefined);
	const landedInRow = cell(false);

	const asLeft = async (kept: Kept): Promise<Kept | undefined> => {
		const { moved } = await lastPlaceOf(db, kept);
		const row = moved ?? (await getDrawing(db, kept.id, { connectionId: kept.connectionId }));
		if (row === undefined || !isLive(row) || row.text !== kept.as(kept.written))
			return undefined;
		return { ...kept, id: row.id, connectionId: row.connectionId };
	};

	const keepUp = async (document: EditorDocument, kept: Kept): Promise<void> => {
		await document.settle();
		const text = document.text();
		if (text === kept.written) return;
		const { id, connectionId, as, written } = kept;
		const outcome = await saveDrawing(db, id, as(text), {
			expected: as(written),
			connectionId,
		});
		if (outcome === 'changed') throw new Error(`The copy ${id} was changed from elsewhere`);
		const next = { ...kept, written: text };
		partial.current = next;
		await keepUp(document, next);
	};

	const keep = async (
		document: EditorDocument,
		begin: (text: string) => Promise<Kept>
	): Promise<Kept> => {
		const before = partial.current;
		const kept =
			(before === undefined ? undefined : await asLeft(before)) ??
			(await begin(document.text()));
		partial.current = kept;
		await keepUp(document, kept);
		return kept;
	};

	const copyBeside = (document: EditorDocument, row: DrawingRecord): Promise<Kept> =>
		keep(document, async (text) => {
			const at = new Date();
			const id = crypto.randomUUID();
			const title = t('editor.conflictTitle', {
				title: readDrawingTitle(text) ?? row.title,
				stamp: conflictStamp(at),
			});
			const as = (from: string) => withDrawingId(withDrawingTitle(from, title), id);
			const { connectionId } = await createDrawing(db, {
				id,
				title,
				text: as(text),
				folderPath: parentPath(row.path),
				connectionId: row.connectionId,
				filename: (names) => basename(conflictPath(row.path, at, names)),
				madeIn: madeIn.current,
			});
			return { id, title, connectionId, as, written: text };
		});

	const replace = (document: EditorDocument, row: DrawingRecord, into: string): Promise<Kept> =>
		keep(document, async (text) => {
			const id = crypto.randomUUID();
			const title = readDrawingTitle(text) ?? row.title;
			const as = (from: string) => withDrawingId(from, id);
			const { connectionId } = await createDrawing(db, {
				id,
				title,
				text: as(text),
				folderPath: parentPath(row.path),
				connectionId: into,
				madeIn: madeIn.current,
			});
			return { id, title, connectionId, as, written: text };
		});

	const landIn = async (document: EditorDocument, row: DrawingRecord): Promise<KeptCopy> => {
		const { id, connectionId, title } = row;
		const text = withDrawingId(document.text(), row.id);
		const outcome = await saveDrawing(db, row.id, text, {
			expected: expected(),
			connectionId,
		});
		if (outcome === 'changed') {
			return copyBeside(document, row);
		}
		landedInRow.current = true;
		landed(text);
		await document.settle();
		if (withDrawingId(document.text(), row.id) !== text) return landIn(document, row);
		return { id, title, connectionId };
	};

	const whereIs: EditKeeper['whereIs'] = async (copy) => {
		const { id, title, connectionId } = (await lastPlaceOf(db, copy)).moved ?? copy;
		const showing = (await activeConnectionId(db)) === connectionId;
		return { id, title, connectionId, showing };
	};

	const place: EditKeeper['place'] = async (document, row, { moved, connectionId }) => {
		if (moved === undefined) {
			return whereIs(await replace(document, row, connectionId));
		}
		try {
			return await whereIs(await landIn(document, moved));
		} catch (error) {
			const now = await lastPlaceOf(db, row);
			if (now.moved !== undefined && drawingRef(now.moved) === drawingRef(moved)) throw error;
			return place(document, row, now);
		}
	};

	return {
		learnSource: () => {
			void db.syncState.get(source).then(
				(state) => {
					if (state === undefined) return;
					madeIn.current = { ...identityOf(state), connectionId: source };
				},
				() => undefined
			);
		},
		forget: () => {
			partial.current = undefined;
			landedInRow.current = false;
		},
		hasWritten: () => partial.current !== undefined || landedInRow.current,
		copyBeside,
		whereIs,
		place,
	};
};
