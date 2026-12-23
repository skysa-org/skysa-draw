import type { DrawDatabase } from './db.js';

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
		return undefined;
	}
};
