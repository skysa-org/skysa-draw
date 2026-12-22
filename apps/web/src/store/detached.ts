import {
	type Detached,
	type DrawDatabase,
	LOCAL_CONNECTION_ID,
	refIn,
	type SyncStateRecord,
} from './db.js';
import type { SourceIdentity } from './goneSources.js';
import type { SettledEditors } from './heldEdits.js';
import { isLiveSource } from './rowStates.js';

/**
 * `state`, as a detached source's row.
 *
 * What says whose the drawings are is kept — provider, account, the name the
 * server last gave it, and the install's client id — since that is how the user
 * tells which source is in question and how a reconnect knows the rows are
 * going home. `resumeUnverified` is kept as well: a resumed source nobody had
 * checked yet is still one whose clean rows are a memory and not a fact
 * (`store/unsynced.ts`), and dropping the flag would let a discard count them
 * as safely on the remote.
 *
 * Everything that reaches the remote goes: the cursor, so the first pull after
 * a reconnect is a full scan that brings back what was removed here; the root,
 * which belongs to a folder that may be another one by then; and the access
 * token, which is a live key to the account and has no business outliving the
 * connection. A row already detached keeps the time it first was.
 */
export const detachedFrom = (
	state: SyncStateRecord,
	reason: Detached['reason'],
	at: number
): SyncStateRecord => ({
	connectionId: state.connectionId,
	...(state.provider === undefined ? {} : { provider: state.provider }),
	...(state.accountId === undefined ? {} : { accountId: state.accountId }),
	...(state.displayName === undefined ? {} : { displayName: state.displayName }),
	clientId: state.clientId,
	...(state.resumeUnverified === true ? { resumeUnverified: true } : {}),
	detached: state.detached ?? { at, reason },
});

/** Whether a source is on the device: one with a row, or the device's own pile. */
export const isSourceHere = async (
	db: Pick<DrawDatabase, 'syncState'>,
	connectionId: string
): Promise<boolean> =>
	connectionId === LOCAL_CONNECTION_ID || (await db.syncState.get(connectionId)) !== undefined;

/** The source writing was made in, as its writer knew it. */
export type MadeIn = Partial<SourceIdentity> & Readonly<{ connectionId: string }>;

/**
 * Where writing an editor still held goes: into `connectionId`, or where that
 * has gone from the device, back to the source it was made in, made again
 * detached if it has gone too, since a drawing under a source with no row is
 * one nothing lists. Never into another source or the device's own pile, which
 * the next account connected would take. Inside the transaction that writes
 * the drawing.
 */
export const sourceToHold = async (
	db: Pick<DrawDatabase, 'syncState'>,
	connectionId: string,
	madeIn: MadeIn,
	at: number
): Promise<string> => {
	if (await isSourceHere(db, connectionId)) return connectionId;
	if (await isSourceHere(db, madeIn.connectionId)) return madeIn.connectionId;
	const clientId = madeIn.clientId ?? crypto.randomUUID();
	await db.syncState.put(detachedFrom({ ...madeIn, clientId }, 'interrupted', at));
	return madeIn.connectionId;
};

/**
 * Write onto a source's row only while the device still syncs it.
 *
 * For what a sync run learns on its way — a token, the root, when it last
 * pulled — which can land after the source was let go. A row that has gone
 * must not come back, which `update` alone would see to; a row that is still
 * there *detached* must not be handed a live access token or a root either,
 * and only reading it first can tell.
 */
export const updateLive = (
	db: DrawDatabase,
	connectionId: string,
	change: (state: SyncStateRecord) => SyncStateRecord
): Promise<void> =>
	db.transaction('rw', db.syncState, async () => {
		const state = await db.syncState.get(connectionId);
		if (state === undefined || !isLiveSource(state)) return;
		await db.syncState.put(change(state));
	});

/**
 * Whether the editors hold text for one of this source's drawings that the store
 * would not take — or hold something they could not even say about. The
 * question a discard has to ask: the store is not the whole of what the user
 * wrote in this source, so the list it would show is not the whole of what
 * would go.
 *
 * Here rather than in `heldEdits.ts`, which the database module reaches
 * through `staleTab.ts` and so must import nothing of it back.
 */
export const holdsTextFor = (settled: SettledEditors, connectionId: string): boolean =>
	settled.rejected > 0 || settled.failing.some((ref) => refIn(ref, connectionId));
