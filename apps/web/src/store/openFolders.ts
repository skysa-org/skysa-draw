import type { DrawDatabase } from './db.js';
import { folderPaths } from './folderPaths.js';

/** How many folders a source keeps open, oldest opened first out. */
export const OPEN_KEPT = 500;

const open = folderPaths('openFolders', OPEN_KEPT);

export const getOpenFolders = open.get;

/** Open or shut `paths`. */
export const setFoldersOpen = (
	db: DrawDatabase,
	connectionId: string,
	paths: readonly string[],
	isOpen: boolean
): Promise<void> => open.set(db, connectionId, paths, isOpen);

/** Those that were open are open where they are now. */
export const moveOpenFolders = open.move;

/** None of them is open, so a folder made later at one of those paths starts shut. */
export const forgetOpenFolders = open.forget;
