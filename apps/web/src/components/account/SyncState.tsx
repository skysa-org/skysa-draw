import { answer, type Asked, type InstanceConfig, type SchedulerStatus } from '@skysa/client';
import { parentPath } from '@skysa/storage';
import { Link } from '@tanstack/react-router';
import { useLiveQuery } from 'dexie-react-hooks';

import { t } from '../../i18n/t.js';
import { placeHash } from '../../routes/-home/place.js';
import { useDb } from '../../store/database.js';
import type { SyncStateRecord } from '../../store/db.js';
import { getDrawing } from '../../store/drawings.js';
import { isTombstone } from '../../store/rowStates.js';
import { CONNECTABLE } from '../../sync/account.js';
import { useSyncStatus } from '../../sync/runtime.js';
import { needsReconnect } from '../../sync/status.js';
import { ConnectButton } from '../sources/connect/ConnectButton.js';
import type { Client, Sync } from './clients.js';
import { Question, QuestionActions } from './Question.js';
import { conflictMessage, statusMessage } from './statusWords.js';
import { UnreadableNotice } from './SyncNotices.js';

const StuckDrawing = ({ drawingId }: Readonly<{ drawingId: string }>) => {
	const database = useDb();
	const found = useLiveQuery(
		async () => ({ drawing: await getDrawing(database, drawingId) }),
		[database, drawingId]
	);
	const drawing = found?.drawing;
	if (drawing === undefined || isTombstone(drawing)) return null;
	const folder = parentPath(drawing.path);
	return (
		<p className="muted">
			<Link to="/" hash={placeHash({ folder, drawing: drawing.id })}>
				{t('account.openDrawing')}
			</Link>
		</p>
	);
};

const Denied = ({
	status,
	syncable,
	config,
}: Readonly<{
	status: SchedulerStatus;
	syncable: boolean;
	config: Asked<InstanceConfig>;
}>) => {
	if (!syncable || status.phase !== 'attention' || status.refusal !== 'not_entitled') return null;
	const reason = status.denial?.reason;
	const gate = answer(config)?.connectGate;
	if (reason === undefined && gate === undefined) return null;
	return (
		<p className="muted">
			{reason}
			{reason !== undefined && gate !== undefined && ' '}
			{gate !== undefined && (
				<a href={gate.action.url} rel="noreferrer">
					{gate.action.label}
				</a>
			)}
		</p>
	);
};

/** A source the app can sync, and so re-scan: one at a provider it can still connect. */
export const isSyncable = (bound: SyncStateRecord): boolean =>
	bound.provider !== undefined && CONNECTABLE.includes(bound.provider);

/**
 * A source's first import, while it fills: the panel offers nothing about
 * syncing until it is done, since what a re-scan or a disconnect would act on
 * is only part of what is arriving.
 */
export const importingHere = (bound: SyncStateRecord): boolean => bound.importing !== undefined;

/**
 * What to do about how syncing is going, above the status line
 * (`StatusLine`), which says how it is going itself: here, then, only where it
 * has stopped on something the user has to deal with. Not a live region: it
 * changes on every sync, every minute, and a screen reader announcing each one
 * would be noise; the panel is where the user looks.
 */
export const SyncState = ({
	client,
	sync,
	bound,
	label,
	reconnectable,
	config,
	returnTo,
	navigate,
	rescanning,
	onRescanning: setRescanning,
}: Readonly<{
	client: Client;
	sync: Sync;
	bound: SyncStateRecord;
	label: string;
	reconnectable: boolean;
	config: Asked<InstanceConfig>;
	returnTo: string;
	navigate?: (url: string) => void;
	rescanning: boolean;
	onRescanning: (asking: boolean) => void;
}>) => {
	const status = useSyncStatus(sync);
	const syncable = isSyncable(bound);
	const message = statusMessage(status, label, syncable);
	const reconnect = needsReconnect(status);
	const cannotReach =
		status.refusal === 'credential_revoked' || status.refusal === 'credential_required';

	return (
		<>
			{reconnect && (
				<p className="account-problem">
					{cannotReach
						? t('account.reconnect.cannotReach', { provider: label })
						: t('account.reconnect.needed', { provider: label })}
				</p>
			)}
			{reconnect && reconnectable && bound.provider !== undefined && (
				<ConnectButton
					client={client}
					provider={bound.provider}
					returnTo={returnTo}
					{...(navigate === undefined ? {} : { navigate })}
				>
					{t('account.reconnect.again')}
				</ConnectButton>
			)}
			{message !== null && status.phase === 'attention' && <p className="muted">{message}</p>}
			<Denied status={status} syncable={syncable} config={config} />
			{status.phase === 'attention' && status.stuck?.noteId !== undefined && (
				<StuckDrawing drawingId={status.stuck.noteId} />
			)}
			{status.conflicts.length > 0 && (
				<p className="muted">{conflictMessage(status.conflicts.length)}</p>
			)}
			<UnreadableNotice files={bound.unreadable} label={label} />
			{status.phase !== 'local' && syncable && rescanning && (
				<Question
					className="account-confirm"
					label={t('account.rescan.confirm')}
					onClose={() => {
						setRescanning(false);
					}}
				>
					<p className="muted">{t('account.rescan.question', { provider: label })}</p>
					<QuestionActions
						primary={
							<button
								type="button"
								className="primary"
								disabled={status.phase === 'syncing'}
								onClick={() => {
									setRescanning(false);
									void sync.resync();
								}}
							>
								{t('account.rescan.confirm')}
							</button>
						}
					/>
				</Question>
			)}
		</>
	);
};
