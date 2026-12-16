import { useDb } from '../store/database.js';
import type { DrawingRecord } from '../store/db.js';
import { useLibraryPrefs } from '../store/hooks.js';
import { setDrawingPinned } from '../store/pins.js';

/**
 * Whether the open drawing is pinned to the top of its group on this device,
 * and the way to change it (`store/pins.ts`): `undefined` until the drawing
 * and the prefs of its source are both read, or while it is not in the source
 * showing, whose pins the library has.
 */
export const useDrawingPin = (
	row: DrawingRecord | undefined
): Readonly<{ pinned: boolean; toggle: () => void }> | undefined => {
	const db = useDb();
	const prefs = useLibraryPrefs();
	if (row === undefined || prefs?.connectionId !== row.connectionId) return undefined;
	const pinned = prefs.pins.drawings.has(row.id);
	return {
		pinned,
		toggle: () => void setDrawingPinned(db, row.connectionId, row.id, !pinned),
	};
};
