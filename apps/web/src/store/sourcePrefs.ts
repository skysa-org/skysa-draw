import { z } from 'zod';

import type { DrawDatabase } from './db.js';
import { mergeLastOpen } from './lastOpen.js';
import { OPEN_KEPT } from './openFolders.js';
import { PINS_KEPT } from './pins.js';
import { PREF_KEYS, readJson, sourceKey, type SourcePref } from './prefs.js';

/** Where an account's prefs wait while none of its sources is on the device. */
export const heldFor = (account: string): string => `account:${account}`;

type Merge = (own: string | undefined, carried: readonly string[]) => string | undefined;

const list = z.array(z.string());

const both =
	(limit: number): Merge =>
	(own, carried) => {
		const theirs = carried.flatMap((value) => readJson(value, list) ?? []);
		if (theirs.length === 0) return own;
		const all = [...theirs, ...(readJson(own, list) ?? [])];
		return JSON.stringify(all.filter((item, at) => all.lastIndexOf(item) === at).slice(-limit));
	};

const MERGES: Readonly<Record<SourcePref, Merge>> = {
	lastOpen: mergeLastOpen,
	openFolders: both(OPEN_KEPT),
	pinnedFolders: both(PINS_KEPT),
	bottomPinnedFolders: both(PINS_KEPT),
	pinnedDrawings: both(PINS_KEPT),
};

type Ends = Readonly<Record<'pinnedFolders' | 'bottomPinnedFolders', string | undefined>>;

const oneEnd = (
	merged: Ends,
	ids: readonly string[],
	value: (name: SourcePref, id: string) => string | undefined
): Ends => {
	const placed = ids.flatMap((id) => [
		...(readJson(value('pinnedFolders', id), list) ?? []).map((path) => [path, 'top'] as const),
		...(readJson(value('bottomPinnedFolders', id), list) ?? []).map(
			(path) => [path, 'bottom'] as const
		),
	]);
	const end = new Map([...placed].reverse());
	const at = (raw: string | undefined, wanted: 'top' | 'bottom') => {
		const paths = readJson(raw, list);
		return paths === undefined
			? raw
			: JSON.stringify(paths.filter((path) => end.get(path) === wanted));
	};
	return {
		pinnedFolders: at(merged.pinnedFolders, 'top'),
		bottomPinnedFolders: at(merged.bottomPinnedFolders, 'bottom'),
	};
};

const mergeInto = (
	db: Pick<DrawDatabase, 'prefs'>,
	from: readonly string[],
	connectionId: string,
	{ theirsFirst = false }: { theirsFirst?: boolean } = {}
): Promise<unknown> => {
	const ids = theirsFirst ? [...from, connectionId] : [connectionId, ...from];
	const keys = PREF_KEYS.flatMap((name) => ids.map((id) => sourceKey(name, id)));
	return db.prefs.bulkGet(keys).then((rows) => {
		const stored = new Map(keys.map((key, at) => [key, rows[at]?.value]));
		const value = (name: SourcePref, id: string) => stored.get(sourceKey(name, id));
		const merged = Object.fromEntries(
			PREF_KEYS.map((name) => {
				const [first, ...rest] = ids.map((id) => value(name, id));
				const carried = rest.flatMap((each) => each ?? []);
				return [name, carried.length === 0 ? first : MERGES[name](first, carried)];
			})
		) as Record<SourcePref, string | undefined>;
		const after = { ...merged, ...oneEnd(merged, ids, value) };
		const changed = PREF_KEYS.flatMap((name) => {
			const now = after[name];
			return now === undefined || now === value(name, connectionId)
				? []
				: [{ key: sourceKey(name, connectionId), value: now }];
		});
		const gone = from.flatMap((id) =>
			PREF_KEYS.flatMap((name) =>
				value(name, id) === undefined ? [] : [sourceKey(name, id)]
			)
		);
		return (changed.length === 0 ? Promise.resolve() : db.prefs.bulkPut(changed)).then(() =>
			gone.length === 0 ? undefined : db.prefs.bulkDelete(gone)
		);
	});
};

/**
 * A source leaving the device: what it remembered waits for its `account`
 * (`accountKey`), merged into what that account holds already as the newer of
 * the two, and is given back to it on the next bind. Forgotten where no
 * account was named.
 */
export const holdSourcePrefs = (
	db: Pick<DrawDatabase, 'prefs'>,
	connectionId: string,
	account: string | undefined
): Promise<unknown> =>
	account === undefined
		? db.prefs.bulkDelete(PREF_KEYS.map((name) => sourceKey(name, connectionId)))
		: mergeInto(db, [connectionId], heldFor(account), { theirsFirst: true });

/**
 * Rows of `from` gone into `connectionId` for good: a source resumed, the
 * account's held prefs (`heldFor`), the device's own drawings. What each
 * remembered goes with them, and `from`'s rows go.
 */
export const carrySourcePrefs = (
	db: Pick<DrawDatabase, 'prefs'>,
	from: readonly string[],
	connectionId: string
): Promise<unknown> => (from.length === 0 ? Promise.resolve() : mergeInto(db, from, connectionId));
