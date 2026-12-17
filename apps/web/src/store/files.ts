import type { FileBytesRecord, FileKey, FileRecord } from './db.js';

export const fileKey = (file: Pick<FileRecord, 'connectionId' | 'id'>): FileKey => [
	file.connectionId,
	file.id,
];

/**
 * Whether held bytes are the file's: held because they are not up yet, or
 * cached under the version the row is bound to. The rule `fileBytes` in
 * `sync/store.ts` hands bytes back by, and stated once for both.
 */
export const heldBytesAreCurrent = (file: FileRecord, held: FileBytesRecord): boolean =>
	held.pinned === 1 || (held.version !== undefined && held.version === file.remoteVersion);
