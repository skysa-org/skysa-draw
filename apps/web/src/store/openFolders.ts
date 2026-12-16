import type { DrawDatabase } from './db.js';
import { folderPaths } from './folderPaths.js';

/**
 * Which folders are open in the sidebar, per source, on this device: the ones
 * whose folders inside them are listed. Every other folder is shut, so a
 * library of hundreds of folders nested deep opens as the short list of its
 * top level (skysa-notes' record 0004). Open rather than shut is what is kept,
 * so a folder nobody has opened is shut wherever it came from. Kept by path,
 * and so moved with the folder and let go of with it (`folderPaths`).
 */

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
