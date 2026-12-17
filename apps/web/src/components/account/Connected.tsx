import {
	answer,
	type Asked,
	type Grant,
	type InstanceConfig,
	type SchedulerStatus,
} from '@skysa/client';
import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useRef, useState } from 'react';

import { t } from '../../i18n/t.js';
import { useDb } from '../../store/database.js';
import type { SyncStateRecord } from '../../store/db.js';
import { holdsAnything, type Library } from '../../store/exportDrawings.js';
import { useConnectedSources } from '../../store/hooks.js';
import type { Unsynced } from '../../store/unsynced.js';
import {
	type AccountState,
	type LetGoInput,
	PROVIDER_LABELS,
	type UnsentAnswer,
} from '../../sync/account.js';
import { useSyncStatus } from '../../sync/runtime.js';
import type { AccountSlot } from '../sources/SourcePanel.js';
import type { Client, Sync } from './clients.js';
import { Devices, stillSignedIn, useGrants } from './Devices.js';
import { DisconnectDialog } from './DisconnectDialog.js';
import { DownloadAll, type Downloading, downloadItem, useDownloadAll } from './DownloadAll.js';
import { otherLiveSources } from './MoveUnsent.js';
import { ActionsMenu } from './PanelMenus.js';
import { Question, QuestionActions } from './Question.js';
import { StatusLine, SyncBar, SyncDetails } from './StatusLine.js';
import { lineStatus, syncCount } from './statusWords.js';
import {
	offersDisconnect,
	offersDownload,
	offersRescan,
	stoppedBy,
	storageItems,
	worthPushing,
} from './storageItems.js';
import { LeftAtProvider, UnseenDialog, unseenItem } from './SyncNotices.js';
import { importingHere, isSyncable, SyncState } from './SyncState.js';
import { useAsked } from './useAsked.js';
import { type Disconnecting, prepare } from './useDisconnects.js';

const accountName = (state: AccountState | undefined, bound: SyncStateRecord): string | null => {
	const said =
		state?.kind === 'connected' && state.connection.id === bound.connectionId
			? state.connection.displayName
			: null;
	return said ?? bound.displayName ?? null;
};

const providerLabel = (bound: SyncStateRecord): string =>
	bound.provider === undefined ? t('connection.someStorage') : PROVIDER_LABELS[bound.provider];

interface ConnectedProps {
	readonly client: Client;
	readonly sync: Sync;
	readonly bound: SyncStateRecord;
	readonly config: Asked<InstanceConfig>;
	readonly account: Asked<AccountState>;
	readonly disconnects: Readonly<Record<string, Disconnecting>>;
	readonly onDisconnect: (
		connectionId: string,
		answer: Omit<LetGoInput, 'connectionId'>
	) => Promise<void>;
	readonly download: (listed: Unsynced) => Promise<void>;
	readonly downloadAll: (library: Library) => void;
	readonly returnTo: string;
	readonly navigate?: (url: string) => void;
	readonly slot?: AccountSlot;
}

const ConnectedFoot = ({
	slot,
	bound,
	status,
	label,
	displayName,
	client,
	grants,
	onGrantsChanged,
	downloadable,
	holds,
	downloading,
	onPause,
	...actions
}: Readonly<
	Omit<Parameters<typeof storageItems>[0], 'about' | 'phase' | 'download'> & {
		slot: AccountSlot | undefined;
		onPause: () => void;
		downloadable: boolean;
		holds: boolean | undefined;
		downloading: Downloading;
		status: SchedulerStatus;
		label: string;
		displayName: string | null;
		client: Client;
		grants: Asked<Grant[]>;
		onGrantsChanged: () => void;
	}
>) => {
	const [about, setAbout] = useState(false);
	const [details, setDetails] = useState(false);
	const tappable = !importingHere(bound) && status.phase !== 'local';
	const items = storageItems({
		...actions,
		bound,
		phase: status.phase,
		download: downloadItem(offersDownload(downloadable, holds), downloading),
		about: unseenItem(bound.provider, label, () => {
			setAbout(true);
		}),
	});
	const said = lineStatus(status, label, isSyncable(bound));
	const count = syncCount(status.progress, label);
	const title = [
		displayName === null
			? t('account.title.syncing', { provider: label })
			: t('account.title.syncingAs', { provider: label, account: displayName }),
		said.title,
	]
		.filter((line) => line !== null)
		.join('\n');
	return (
		<>
			{about && (
				<UnseenDialog
					provider={bound.provider}
					onClose={() => {
						setAbout(false);
					}}
				/>
			)}
			{details && (
				<SyncDetails
					status={status}
					label={label}
					displayName={displayName}
					syncable={isSyncable(bound)}
					onPause={onPause}
					onResume={actions.syncNow}
					onClose={() => {
						setDetails(false);
					}}
				/>
			)}
			<StatusLine
				text={said.text}
				title={title}
				{...(tappable
					? {
							onDetails: () => {
								setDetails(true);
							},
						}
					: {})}
			>
				<Devices
					client={client}
					connectionId={bound.connectionId}
					grants={grants}
					onChanged={onGrantsChanged}
				/>
			</StatusLine>
			{count !== undefined && <SyncBar count={count} />}
			<ActionsMenu slot={slot} name={displayName ?? label} items={items} />
		</>
	);
};

type Step =
	| Readonly<{ kind: 'closed' }>
	| Readonly<{ kind: 'pushing'; onServer: boolean }>
	| Readonly<{ kind: 'asking'; onServer: boolean } & Awaited<ReturnType<typeof prepare>>>;

export const Connected = ({
	client,
	sync,
	bound,
	config,
	account,
	disconnects,
	onDisconnect,
	download,
	downloadAll,
	returnTo,
	navigate,
	slot,
}: ConnectedProps) => {
	const database = useDb();
	const [step, setStep] = useState<Step>({ kind: 'closed' });
	const [rescanning, setRescanning] = useState(false);
	const [trouble, setTrouble] = useState<string | null>(null);
	const status = useSyncStatus(sync);
	const connectionId = bound.connectionId;
	const holds = useLiveQuery(
		() => holdsAnything(database, connectionId),
		[database, connectionId]
	);
	const downloading = useDownloadAll(connectionId, downloadAll);
	const sources = useConnectedSources();
	const targets = otherLiveSources(sources, connectionId);
	const devices = useGrants(client, connectionId);
	const disconnecting = disconnects[connectionId];
	const busy = disconnecting?.busy === true;
	const problem = disconnecting?.problem ?? null;
	const stranded = disconnecting?.stranded === true;
	const asking = useRef(0);
	const open = step.kind !== 'closed';
	const cancel = useCallback(() => {
		asking.current += 1;
		setStep({ kind: 'closed' });
	}, []);

	const label = providerLabel(bound);
	const displayName = accountName(answer(account), bound);

	const pushable = worthPushing(status);

	const ask = (onServer: boolean) => {
		asking.current += 1;
		const mine = asking.current;
		setTrouble(null);
		setStep({ kind: 'pushing', onServer });
		if (onServer) devices.ask();
		void prepare(database, connectionId, pushable ? () => sync.syncNow() : undefined)
			.then((ready) => {
				if (asking.current !== mine) return;
				setStep({ kind: 'asking', onServer, ...ready });
			})
			.catch(() => {
				if (asking.current !== mine) return;
				setStep({ kind: 'closed' });
				setTrouble(t('account.disconnect.unreadable'));
			});
	};

	const answered = (choice: UnsentAnswer) => {
		if (step.kind !== 'asking') return;
		const { seen, onServer } = step;
		void onDisconnect(connectionId, { unsent: choice, seen, onServer }).finally(() => {
			cancel();
		});
	};

	const downloadable = bound.importing === undefined && !open;
	const disconnectBlocked = account.kind === 'asking' || busy;
	useAsked(slot, connectionId, (action) => {
		switch (action) {
			case 'download':
				return { offer: offersDownload(downloadable, holds), act: downloading.start };
			case 'rescan':
				return {
					offer: offersRescan(bound, status.phase),
					act: () => {
						setRescanning(true);
					},
				};
			case 'disconnect':
				return {
					offer: offersDisconnect(open, disconnectBlocked),
					act: () => {
						ask(true);
					},
				};
		}
	});

	return (
		<section className="account" aria-label={t('account.region')}>
			<SyncState
				client={client}
				sync={sync}
				bound={bound}
				label={label}
				reconnectable={answer(config) !== undefined}
				config={config}
				returnTo={returnTo}
				{...(navigate === undefined ? {} : { navigate })}
				rescanning={rescanning}
				onRescanning={setRescanning}
			/>
			{downloadable && <DownloadAll holds={holds} downloading={downloading} />}
			{(problem ?? trouble) !== null && (
				<p className="muted" role="alert">
					{problem ?? trouble}
				</p>
			)}
			{step.kind === 'pushing' && (
				<Question
					key="pushing"
					className="account-confirm"
					label={t('account.disconnect.sending')}
					onClose={cancel}
				>
					<p className="muted">{t('account.disconnect.sendingNow')}</p>
					<QuestionActions />
				</Question>
			)}
			{step.kind === 'asking' && (
				<DisconnectDialog
					label={label}
					displayName={displayName}
					listed={step.listed}
					targets={targets}
					failing={step.failing}
					busy={busy}
					others={stillSignedIn(devices.grants)}
					onServer={step.onServer}
					leftAtProvider={<LeftAtProvider provider={bound.provider} />}
					stopped={stoppedBy(status, step.listed)}
					download={download}
					onAnswer={answered}
					onCancel={cancel}
				/>
			)}
			<ConnectedFoot
				slot={slot}
				bound={bound}
				status={status}
				label={label}
				displayName={displayName}
				rescanning={rescanning}
				onRescan={() => {
					setRescanning(true);
				}}
				downloadable={downloadable}
				holds={holds}
				downloading={downloading}
				stranded={stranded}
				open={open}
				disconnectBlocked={disconnectBlocked}
				syncNow={() => {
					void sync.syncNow();
				}}
				onPause={() => {
					sync.pause();
				}}
				ask={ask}
				client={client}
				grants={devices.grants}
				onGrantsChanged={devices.ask}
			/>
		</section>
	);
};
