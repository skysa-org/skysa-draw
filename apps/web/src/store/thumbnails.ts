import type { DrawDatabase } from './db.js';

/**
 * The library's pictures' texts let go of with the drawings they were made
 * from (docs/decisions/0010-the-address-and-thumbnails.md, "Thumbnails"): a
 * thumbnail's text is a drawing's text less its large pictures, so once a
 * source leaves the device, the texts made of its drawings go too, from the
 * database's `thumbnails` table and from every page's memory of them
 * (`components/list/thumbnailTexts.ts`).
 *
 * Swept after the source's removal has committed, in a transaction of its
 * own, rather than inside it: the table is no source's (`store/scopes.ts`),
 * and a sweep that failed would otherwise undo the disconnect. A text is kept
 * while any drawing on the device, in any source, still has the hash it was
 * made from, found by the drawings' `contentHash` index.
 */

/** What a page keeps of thumbnail texts, which a sweep asks and tells. */
export type ThumbnailMemory = Readonly<{
	/** The hashes it holds a text for. */
	hashes: () => readonly string[];
	/** Let go of these. */
	forget: (hashes: readonly string[]) => void;
}>;

const memories = new WeakMap<DrawDatabase, Set<ThumbnailMemory>>();

/** `memory` told of every sweep of `db`'s thumbnails; the way to stop it. */
export const watchThumbnailSweeps = (db: DrawDatabase, memory: ThumbnailMemory): (() => void) => {
	const known = memories.get(db) ?? new Set<ThumbnailMemory>();
	memories.set(db, known.add(memory));
	return () => {
		known.delete(memory);
	};
};

/**
 * Every thumbnail text, stored or in a page's memory, whose hash no drawing
 * on the device has any more, let go of. Never rejects: a sweep that fails
 * leaves what it would have taken for the next, and the table's bound.
 */
export const sweepThumbnails = async (db: DrawDatabase): Promise<void> => {
	const pages = [...(memories.get(db) ?? [])];
	try {
		const dead = await db.transaction('rw', db.thumbnails, db.drawings, async () => {
			const stored = new Set(await db.thumbnails.toCollection().primaryKeys());
			const candidates = [...new Set([...stored, ...pages.flatMap((page) => page.hashes())])];
			if (candidates.length === 0) return [];
			const live = new Set(
				(await db.drawings.where('contentHash').anyOf(candidates).keys()).map(String)
			);
			const gone = candidates.filter((hash) => !live.has(hash));
			await db.thumbnails.bulkDelete(gone.filter((hash) => stored.has(hash)));
			return gone;
		});
		pages.forEach((page) => {
			page.forget(dead);
		});
	} catch {
		// Left for the next sweep.
		return undefined;
	}
};
