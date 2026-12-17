import { type DrawingKey, drawingRef } from './db.js';

const moved = new Map<string, DrawingKey>();

type Named = Readonly<{ connectionId: string; id: string }>;

/**
 * Where a drawing's row went when a bind moved it to another connection under
 * an open editor, in memory for the tab's life. A hint: whoever asks still
 * looks for the row, since the move's transaction may not have committed.
 */
export const movedRows = {
	record: (from: Named, to: Named): void => {
		moved.set(drawingRef(from), [to.connectionId, to.id]);
		moved.delete(drawingRef(to));
	},
	whereNow: (drawing: Named): DrawingKey | undefined => {
		const follow = (key: DrawingKey | undefined, hops: number): DrawingKey | undefined => {
			const next = key === undefined ? undefined : moved.get(JSON.stringify(key));
			return next === undefined || hops === 0 ? key : follow(next, hops - 1);
		};
		return follow(moved.get(drawingRef(drawing)), 8);
	},
	clear: (): void => {
		moved.clear();
	},
};
