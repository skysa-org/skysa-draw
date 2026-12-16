import type { ProviderKind } from '@skysa/protocol';
import { normalizePath } from '@skysa/storage';

import type { DrawDatabase } from './db.js';
import { foldPath } from './naming.js';

/**
 * Whether a source's provider tells two spellings of one name apart, so that
 * `Work` and `work` are two directories there (docs/decisions/0007-folders.md).
 * Google Drive does: a name is a file's property, compared exactly (the kit's
 * `gdrive/wire.ts`). Dropbox and OneDrive do not: `work` is `Work`, spelled
 * as the user last typed it.
 *
 * A source with no provider is taken as one that does not: the local pile,
 * which can be moved into a source of any kind, and a connection not yet
 * named. So is WebDAV, whose servers differ. Folded where the provider would
 * not have folded, the worst is a directory left behind, which a pull brings
 * back as an empty folder; compared exactly where it would have folded, the
 * worst is a directory removed with the folder the user just made in it.
 *
 * This is the remote's rule, for the ops queued for it. The library itself
 * folds on every provider, so that it moves between sources whole.
 */
const tellsCaseApart = (provider: ProviderKind | undefined): boolean => provider === 'gdrive';

/** Two paths as the source's provider compares them: one directory there, or two. */
export type SameDirectory = (a: string, b: string) => boolean;

const exactly: SameDirectory = (a, b) => normalizePath(a) === normalizePath(b);
/** As the library compares, and a provider that folds. */
export const folded: SameDirectory = (a, b) => foldPath(a) === foldPath(b);

/** How the source `connectionId`'s provider compares paths, read where its sync state is. */
export const sameDirectoryIn = async (
	db: Pick<DrawDatabase, 'syncState'>,
	connectionId: string
): Promise<SameDirectory> =>
	tellsCaseApart((await db.syncState.get(connectionId))?.provider) ? exactly : folded;
