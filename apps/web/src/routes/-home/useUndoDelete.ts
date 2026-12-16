import { basename, parentPath } from '@skysa/storage';
import { useCallback, useState } from 'react';

import { t } from '../../i18n/t.js';
import { useDb } from '../../store/database.js';
import { activeConnectionId, type DrawingRecord, drawingRef } from '../../store/db.js';
import type { DeletedFolder } from '../../store/folders.js';
import { SourceGoneError, undeleteDrawing, undeleteFolder } from '../../store/undelete.js';

/** What was deleted last, as it was, for as long as its undo is offered. */
export type Deleted =
	| Readonly<{ kind: 'drawing'; drawing: DrawingRecord }>
	| Readonly<{ kind: 'folder'; folder: DeletedFolder }>;

/** Where an undo leaves the user: the drawing open in its folder, or the folder. */
export type Place = Readonly<{ folder: string; drawing?: string }>;

const key = (deleted: Deleted): string =>
	deleted.kind === 'drawing'
		? drawingRef(deleted.drawing)
		: `${deleted.folder.connectionId}:${deleted.folder.path}`;

/** What the notice says of a delete. */
const deletedMessage = (deleted: Deleted): string => {
	if (deleted.kind === 'drawing') {
		return t('shell.deleted.drawing', {
			title: deleted.drawing.title === '' ? t('drawings.untitled') : deleted.drawing.title,
		});
	}
	const name = basename(deleted.folder.path);
	const count = deleted.folder.drawings.length;
	return count === 0
		? t('shell.deleted.emptyFolder', { name })
		: t('shell.deleted.folder', { name, count });
};

/**
 * The drawing or the folder just deleted, as it was, for as long as the delete
 * can be taken back, and the undo (skysa-notes' `useUndoDelete`, at
 * 2e8d6a3528b203d7825576c53fbf1d581af22325). Here, at the route, because the
 * editor that deleted a drawing goes the moment it is deleted. One at a time:
 * a second delete takes the notice over and the first stays deleted. A failed
 * undo keeps the notice, which holds the only copy of what was deleted, until
 * it is dismissed.
 */
export const useUndoDelete = (go: (place: Place) => void) => {
	const db = useDb();
	const [deleted, setDeleted] = useState<Deleted | undefined>(undefined);
	const [failed, setFailed] = useState<string | undefined>(undefined);
	// The delete whose undo is on its way: the notice goes at the first press,
	// so a second has nothing to press, and comes back only if the undo fails.
	const [undoing, setUndoing] = useState<string | undefined>(undefined);

	const wasDeleted = useCallback((next: Deleted) => {
		setFailed(undefined);
		setDeleted(next);
	}, []);
	const dismiss = useCallback(() => {
		setFailed(undefined);
		setDeleted(undefined);
	}, []);

	const undo = () => {
		if (deleted === undefined || undoing === key(deleted)) return;
		setUndoing(key(deleted));
		const back: Promise<Place> =
			deleted.kind === 'drawing'
				? undeleteDrawing(db, deleted.drawing).then((row) => ({
						folder: parentPath(row.path),
						drawing: row.id,
					}))
				: undeleteFolder(db, deleted.folder).then(() => ({ folder: deleted.folder.path }));
		const from =
			deleted.kind === 'drawing' ? deleted.drawing.connectionId : deleted.folder.connectionId;
		void back.then(
			async (place) => {
				setDeleted((current) =>
					current !== undefined && key(current) === key(deleted) ? undefined : current
				);
				setFailed(undefined);
				setUndoing(undefined);
				// Back where it was, open, if its source is the one showing: the
				// notice outlives a change of source, and it is back in its own.
				if ((await activeConnectionId(db)) === from) go(place);
			},
			(error: unknown) => {
				setUndoing(undefined);
				setFailed(
					error instanceof SourceGoneError
						? t('shell.deleted.sourceGone')
						: t('shell.deleted.notBack')
				);
			}
		);
	};

	return {
		deleted,
		/** What the notice says, and the key it is drawn under: a new delete is a new clock. */
		notice:
			deleted === undefined || undoing === key(deleted)
				? undefined
				: { key: key(deleted), message: deletedMessage(deleted), error: failed },
		wasDeleted,
		dismiss,
		undo,
	};
};
