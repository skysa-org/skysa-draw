import type { SyncStateRecord } from './db.js';

/**
 * The sources this tab has let go of entirely, by connection id: whose account
 * each was, and what it was called.
 *
 * A source goes entirely when nothing it holds is unsent (`detachConnection`,
 * `releaseConnection` in `store/connection.ts`): its row is deleted with its
 * drawings, and with it the only record of which account those drawings were for. An
 * editor in this tab may still be holding text for one of them — typed while the
 * server was being asked, or a save that had been failing — and when that text
 * arrives the drawing is made again under its own source, which has to be made
 * again too. The editor's own session keeps whose its source was for that
 * (`sourceToHold` in `store/detached.ts`), so nothing asks this yet, and
 * `saveDrawing` refuses a gone row. Made from this, the row
 * says whose it is, so the panel can name it and connecting the same account
 * again takes the drawing home; made from nothing, it is "A source" that can only
 * be downloaded or discarded.
 *
 * In memory and per tab because the held edits are: they do not outlive the tab
 * either, and a tab that never had the source cannot be holding text for it.
 */
export type SourceIdentity = Pick<
	SyncStateRecord,
	'provider' | 'accountId' | 'displayName' | 'clientId'
>;

/** Whose a source is, and nothing of how it stood. */
export const identityOf = ({
	provider,
	accountId,
	displayName,
	clientId,
}: SyncStateRecord): SourceIdentity => ({
	...(provider === undefined ? {} : { provider }),
	...(accountId === undefined ? {} : { accountId }),
	...(displayName === undefined ? {} : { displayName }),
	clientId,
});

const gone = new Map<string, SourceIdentity>();

export const goneSources = {
	remember: (state: SyncStateRecord): void => {
		gone.set(state.connectionId, identityOf(state));
	},
	recall: (connectionId: string): SourceIdentity | undefined => gone.get(connectionId),
	forget: (connectionId: string): void => {
		gone.delete(connectionId);
	},
	clear: (): void => {
		gone.clear();
	},
};
