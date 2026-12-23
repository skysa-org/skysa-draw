import type { ProviderKind } from '@skysa/protocol';
import { normalizePath } from '@skysa/storage';

import type { DrawDatabase } from './db.js';
import { foldPath } from './naming.js';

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
