import { z } from 'zod';

import { type DrawDatabase, type DrawingKey, type DrawingRecord, drawingRef } from './db.js';
import { isSourceHere } from './detached.js';
import { readJson } from './prefs.js';
import { isLive } from './rowStates.js';

type Named = Readonly<{ connectionId: string; id: string }>;

export type RowMove = Readonly<{ from: Named; to: Named }>;

type Scope = Pick<DrawDatabase, 'prefs'>;

const PREFIX = 'movedRow:';

/** How long a move is remembered: past it, no tab is taken to hold an edit made before it. */
export const MOVES_KEPT_MS = 30 * 24 * 60 * 60 * 1000;

const stored = z.tuple([z.string(), z.string(), z.number()]);

const keyOf = (drawing: Named): string => `${PREFIX}${drawingRef(drawing)}`;

const follow = async (db: Scope, from: Named, hops: number): Promise<DrawingKey | undefined> => {
	const next = readJson((await db.prefs.get(keyOf(from)))?.value, stored);
	if (next === undefined) return undefined;
	const [connectionId, id] = next;
	const further = hops === 0 ? undefined : await follow(db, { connectionId, id }, hops - 1);
	return further ?? [connectionId, id];
};

/**
 * Where a drawing's row went when it moved to another connection, kept in
 * `prefs` and written in the move's own transaction: every tab finds it, one
 * frozen or not open as the move was made too, and a move rolled back leaves
 * none. A hint: whoever asks still looks for the row, which may have gone since. A row made anew at the
 * key has it forgotten: what moved from there was another.
 */
export const movedRows = {
	record: async (
		db: Scope,
		moves: readonly RowMove[],
		now: () => number = Date.now
	): Promise<void> => {
		if (moves.length === 0) return;
		const at = now();
		await db.prefs
			.where('key')
			.startsWith(PREFIX)
			.filter((row) => at - (readJson(row.value, stored)?.[2] ?? 0) > MOVES_KEPT_MS)
			.delete();
		await db.prefs.bulkDelete(moves.map(({ to }) => keyOf(to)));
		await db.prefs.bulkPut(
			moves.map(({ from, to }) => ({
				key: keyOf(from),
				value: JSON.stringify([to.connectionId, to.id, at]),
			}))
		);
	},
	forget: (db: Scope, drawing: Named): Promise<void> => db.prefs.delete(keyOf(drawing)),
	whereNow: (db: Scope, drawing: Named): Promise<DrawingKey | undefined> =>
		follow(db, drawing, 8),
};

/** What became of a drawing (`lastPlaceOf`). */
export type LastPlace = Readonly<{ moved: DrawingRecord | undefined; connectionId: string }>;

/**
 * What became of a drawing whose row went: its live row where it moved to, if
 * it has one, and the source it was in last. Its own row is read first, and a
 * record followed only where there is none: a tombstone there is a delete, and
 * a drawing made at that key since is no move. One transaction, so a move made
 * meanwhile is seen whole or not at all.
 */
export const lastPlaceOf = (
	db: Pick<DrawDatabase, 'prefs' | 'drawings' | 'syncState' | 'transaction'>,
	drawing: Named
): Promise<LastPlace> =>
	db.transaction('r', db.prefs, db.drawings, db.syncState, async (): Promise<LastPlace> => {
		const { connectionId } = drawing;
		const own = await db.drawings.get([connectionId, drawing.id]);
		const key = own === undefined ? await movedRows.whereNow(db, drawing) : undefined;
		if (key === undefined) return { moved: undefined, connectionId };
		const row = await db.drawings.get(key);
		return {
			moved: isLive(row) ? row : undefined,
			connectionId: (await isSourceHere(db, key[0])) ? key[0] : connectionId,
		};
	});
