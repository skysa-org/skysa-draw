import { type DrawDatabase, drawingRef } from './db.js';

const marks = new Map<string, number | undefined>();

type Named = Readonly<{ connectionId: string; id: string }>;

type Scope = Pick<DrawDatabase, 'syncState'>;

const boundAt = async (db: Scope, drawing: Named): Promise<number | undefined> =>
	(await db.syncState.get(drawing.connectionId))?.boundAt;

/**
 * The drawings the user deleted in this tab, in memory for the tab's life, so
 * that an edit held for a row that has since gone brings back a drawing a sync
 * deleted and never one deleted here. A mark holds for the binding its source
 * had at the delete (`SyncStateRecord.boundAt`): once the source is bound
 * again, the mark no longer counts.
 */
export const deletedHere = {
	add: async (db: Scope, drawing: Named): Promise<void> => {
		marks.set(drawingRef(drawing), await boundAt(db, drawing));
	},
	delete: (drawing: Named): void => {
		marks.delete(drawingRef(drawing));
	},
	has: async (db: Scope, drawing: Named): Promise<boolean> => {
		const ref = drawingRef(drawing);
		return marks.has(ref) && marks.get(ref) === (await boundAt(db, drawing));
	},
	clear: (): void => {
		marks.clear();
	},
};
