import { setTimer } from '@skysa/client';
import { cell } from '@skysa/storage';
import { useLiveQuery } from 'dexie-react-hooks';
import { useDeferredValue, useMemo, useSyncExternalStore } from 'react';

import type { Cancel } from '../lib/timers.js';
import { type ConnectedSource, connectedSources } from './connection.js';
import { useDb } from './database.js';
import {
	activeConnectionId,
	type DrawDatabase,
	type DrawingRecord,
	type FolderRecord,
} from './db.js';
import { drawingsUnder, getDrawing } from './drawings.js';
import { foldersOf } from './folders.js';
import { getOpenFolders } from './openFolders.js';
import { getPins, type Pins } from './pins.js';
import { listRecentDrawings } from './recentDrawings.js';
import { rowsOf } from './rows.js';
import { foundOf, isLive } from './rowStates.js';
import type * as Search from './search.js';
import type { DrawingHit, DrawingSearch } from './search.js';
import { buildFolderTree, type FolderNode, keptTree, withPins } from './tree.js';
import { type FoundDrawing, type SearchRow, searchRows } from './words.js';

/**
 * The store as the screens read it: live queries, re-run when the rows they
 * read change, in this tab or another. `undefined` until the first answer.
 * Each reads the source the app is showing (`activeConnectionId`), so a
 * switch of source, from this tab or another, re-runs them.
 */

export const useFolders = (): FolderRecord[] | undefined => {
	const db = useDb();
	return useLiveQuery(() => foldersOf(db), [db]);
};

/** Every live drawing under a folder, at any depth, newest made first (`drawingsUnder`). */
export const useDrawings = (folderPath: string): DrawingRecord[] | undefined => {
	const db = useDb();
	return useLiveQuery(() => drawingsUnder(db, folderPath), [db, folderPath]);
};

/** The last tree each database's query answered, for the next to keep what has not changed. */
const lastTrees = new WeakMap<DrawDatabase, readonly FolderNode[]>();

/**
 * The folders of the source showing as a tree (`buildFolderTree`): the rows,
 * and the folders the live drawings' paths imply, each counting the drawings
 * directly in it, those pinned on this device first or last at their level
 * (`withPins`). A folder that has not changed is the node it was
 * (`keptTree`), so a row drawn from it is drawn again only when it changes.
 */
export const useFolderTree = (): readonly FolderNode[] | undefined => {
	const db = useDb();
	return useLiveQuery(async () => {
		const source = await activeConnectionId(db);
		const [folders, drawings, pins] = await Promise.all([
			rowsOf(db.folders, source).toArray(),
			rowsOf(db.drawings, source).toArray(),
			getPins(db, source),
		]);
		const built = withPins(
			buildFolderTree({
				paths: folders.map((folder) => folder.path),
				drawingPaths: drawings.filter(isLive).map((drawing) => drawing.path),
			}),
			pins.folders,
			pins.bottomFolders
		);
		const kept = keptTree(lastTrees.get(db), built);
		lastTrees.set(db, kept);
		return kept;
	}, [db]);
};

/** What this device keeps of how the source showing is shown (docs/decisions/0007-folders.md). */
export interface LibraryPrefs {
	readonly connectionId: string;
	/** The folders open in the tree (`store/openFolders.ts`). */
	readonly open: ReadonlySet<string>;
	/** What is pinned (`store/pins.ts`). */
	readonly pins: Pins;
}

/** The library's prefs for the source showing: `undefined` until the store has answered. */
export const useLibraryPrefs = (): LibraryPrefs | undefined => {
	const db = useDb();
	return useLiveQuery(async () => {
		const connectionId = await activeConnectionId(db);
		const [open, pins] = await Promise.all([
			getOpenFolders(db, connectionId),
			getPins(db, connectionId),
		]);
		return { connectionId, open: new Set(open), pins };
	}, [db]);
};

/** The source the app is showing (`activeConnectionId`): `undefined` until the store has answered. */
export const useShowing = (): string | undefined => {
	const db = useDb();
	return useLiveQuery(() => activeConnectionId(db), [db]);
};

/** Every source on this device (`connectedSources`): `undefined` until the store has answered. */
export const useConnectedSources = (): ConnectedSource[] | undefined => {
	const db = useDb();
	return useLiveQuery(() => connectedSources(db), [db]);
};

/**
 * A drawing by its id, in the source named, or the one showing where none is:
 * `loading` until the store has answered for this id there, then the row, or
 * `missing` where there is none or it is deleted here and only waiting for its
 * delete to be sent. The answer carries the id and the source it is for, since
 * a live query keeps its last answer while the next one is asked: the drawing
 * before this one is not this one, and neither is its absence.
 */
export const useDrawing = (
	id: string,
	connectionId?: string
): DrawingRecord | 'loading' | 'missing' => {
	const db = useDb();
	const answer = useLiveQuery(
		async () => ({ id, connectionId, row: await getDrawing(db, id, { connectionId }) }),
		[db, id, connectionId],
		undefined
	);
	if (answer?.id !== id || answer.connectionId !== connectionId) return 'loading';
	return foundOf(answer.row);
};

/** Search's module, MiniSearch with it, fetched the first time a search opens. */
const searchModule = (): Promise<typeof Search> => import('./search.js');

const errorOf = (error: unknown): Error =>
	error instanceof Error ? error : new Error(String(error));

interface Watchers {
	readonly add: (notify: () => void) => boolean;
	readonly remove: (notify: () => void) => boolean;
	readonly tell: () => void;
	readonly watched: () => boolean;
}

const watchersOf = (): Watchers => {
	const all = cell<ReadonlySet<() => void>>(new Set());
	return {
		add: (notify) => {
			const first = all.current.size === 0;
			all.current = new Set([...all.current, notify]);
			return first;
		},
		remove: (notify) => {
			all.current = new Set([...all.current].filter((one) => one !== notify));
			return all.current.size === 0;
		},
		tell: () => {
			all.current.forEach((notify) => {
				notify();
			});
		},
		watched: () => all.current.size > 0,
	};
};

interface Loading {
	readonly pending?: true;
	readonly module?: typeof Search;
	readonly failed?: Error;
}

const loading = cell<Loading>({});
const loadWatchers = watchersOf();

const loadNow = (): Loading => loading.current;

const watchLoad = (notify: () => void): (() => void) => {
	if (
		loadWatchers.add(notify) &&
		loading.current.module === undefined &&
		loading.current.pending !== true
	) {
		loading.current = { pending: true };
		void searchModule().then(
			(module) => {
				loading.current = { module };
				loadWatchers.tell();
			},
			(error: unknown) => {
				loading.current = loadWatchers.watched() ? { failed: errorOf(error) } : {};
				loadWatchers.tell();
			}
		);
	}
	return () => {
		if (loadWatchers.remove(notify) && loading.current.failed !== undefined)
			loading.current = {};
	};
};

const watchNothing = (): (() => void) => () => undefined;

interface Build {
	readonly built?: Readonly<{ search: DrawingSearch }>;
	readonly failed?: Error;
}

const NOTHING_BUILT: Build = {};
const nothingBuilt = (): Build => NOTHING_BUILT;

interface SearchBuild {
	readonly search: DrawingSearch;
	readonly watch: (rows: readonly SearchRow[] | undefined) => (notify: () => void) => () => void;
	readonly now: () => Build;
}

const buildOf = (search: DrawingSearch): SearchBuild => {
	const state = cell<Build>(NOTHING_BUILT);
	const watchers = watchersOf();
	const asked = cell<readonly SearchRow[] | undefined>(undefined);
	const stopping = cell<Cancel | undefined>(undefined);
	const change = (now: Build): void => {
		state.current = now;
		watchers.tell();
	};
	const agreed = (): void => {
		change({ ...state.current, built: { search } });
	};
	const refresh = (rows: readonly SearchRow[] | undefined): void => {
		if (rows === undefined || rows === asked.current) return;
		asked.current = rows;
		void search.refresh(rows, agreed).then(
			(agrees) => {
				if (agrees) agreed();
			},
			(error: unknown) => {
				change({ ...state.current, failed: errorOf(error) });
			}
		);
	};
	return {
		search,
		watch: (rows) => (notify) => {
			stopping.current?.();
			stopping.current = undefined;
			watchers.add(notify);
			refresh(rows);
			return () => {
				if (!watchers.remove(notify)) return;
				stopping.current = setTimer(() => {
					stopping.current = undefined;
					asked.current = undefined;
					search.stop();
				}, 0);
			};
		},
		now: () => state.current,
	};
};

/**
 * Drawings matching what the user has typed, across every folder of every
 * source (docs/ARCHITECTURE.md §7, "Search"). `undefined` only while the
 * index for the search is first being built; an empty array means nothing
 * matched, or nothing was asked.
 *
 * skysa-notes' `useNoteSearch` (at 2e8d6a3), whose reasons are this one's.
 * The index is the searching component's: built as the field takes the
 * cursor (`focused`), not at the first letter, so it is ready, or nearly,
 * when the letters come; let go when the field has neither the cursor nor
 * anything in it. The drawings are read for the search, not for the query:
 * when it opens and whenever a drawing changes under it, never because a
 * letter was typed. And here, unlike notes, the module that indexes is itself
 * loaded as the search opens (`searchModule`), so the app's first load does
 * not carry it.
 */
export const useDrawingSearch = (query: string, focused = false): DrawingHit[] | undefined => {
	const db = useDb();
	const searching = query.trim() !== '';
	const open = focused || searching;
	const loaded = useSyncExternalStore(open ? watchLoad : watchNothing, loadNow);
	const { module } = loaded;
	// One index for each search, so the last one's goes with it.
	const build = useMemo(
		() => (open && module !== undefined ? buildOf(module.createDrawingSearch()) : undefined),
		[open, module]
	);
	const search = build?.search;
	const read = useLiveQuery(
		async () => (search === undefined ? undefined : { search, rows: await searchRows(db) }),
		[search, db]
	);
	// `useLiveQuery` keeps its last value across a change of dependencies, so
	// without this a search opened again would be answered from the read of the
	// one before it.
	const held = read?.search === search ? read : undefined;

	// Refreshed for the read React holds, not whichever finished last, and
	// answering once every drawing is indexed, by name at least; asked again
	// as the big drawings' words come in after (`onWords`), a new object so
	// the answers are worked out again.
	const watch = useMemo(() => build?.watch(held?.rows) ?? watchNothing, [build, held]);
	const state = useSyncExternalStore(watch, build?.now ?? nothingBuilt);
	// As a transition, so the answers are drawn where a key can cut in.
	const deferred = useDeferredValue(state.built);
	const built = deferred?.search === search ? deferred : undefined;

	const answers = useMemo(() => {
		if (!searching) return [];
		return built?.search.find(query);
	}, [built, query, searching]);
	// A build that failed is thrown where the answers are drawn, not left
	// saying "Searching…" for ever.
	const failed = loaded.failed ?? state.failed;
	if (failed !== undefined) throw failed;
	return answers;
};

/**
 * The drawings opened lately on this device, newest first, for the search
 * field to list before anything is typed in it (`store/recentDrawings.ts`),
 * less `skip`, the drawing on screen, as a `drawingRef`. Read only while
 * `open`, while the field has the cursor, as the search's own drawings are.
 * `undefined` while not, and until first read.
 */
export const useRecentDrawings = (
	open: boolean,
	skip: string | undefined
): FoundDrawing[] | undefined => {
	const db = useDb();
	return useLiveQuery(
		() => (open ? listRecentDrawings(db, skip) : Promise.resolve(undefined)),
		[open, skip, db]
	);
};
