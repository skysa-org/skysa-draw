import type { Asked, InstanceConfig } from '@skysa/client';
import { useLiveQuery } from 'dexie-react-hooks';
import { useSyncExternalStore } from 'react';

import { t } from '../../i18n/t.js';
import { useDb } from '../../store/database.js';
import { LOCAL_CONNECTION_ID } from '../../store/db.js';
import { holdsAnything, type Library } from '../../store/exportDrawings.js';
import type { Keeping } from '../../store/keeping.js';
import type { AccountSlot } from '../sources/SourcePanel.js';
import { DownloadAll, downloadItem, useDownloadAll } from './DownloadAll.js';
import { ActionsMenu } from './PanelMenus.js';
import { StatusLine } from './StatusLine.js';
import { offersDownload } from './storageItems.js';
import { useAsked } from './useAsked.js';

const useKept = (keep: Keeping) => useSyncExternalStore(keep.subscribe, keep.state);

/**
 * The panel while nothing is connected: where the drawings are, and what
 * there is to know about keeping them. The way to connect is the `+` above,
 * which has its words while nothing is connected.
 */
export const NotConnected = ({
	config,
	downloadAll,
	keep,
	slot,
}: Readonly<{
	config: Asked<InstanceConfig>;
	downloadAll: (library: Library) => void;
	keep: Keeping;
	slot?: AccountSlot;
}>) => {
	const database = useDb();
	const holds = useLiveQuery(() => holdsAnything(database, LOCAL_CONNECTION_ID), [database]);
	const downloading = useDownloadAll(LOCAL_CONNECTION_ID, downloadAll);
	useAsked(slot, LOCAL_CONNECTION_ID, (action) => ({
		offer: action === 'download' ? offersDownload(true, holds) : 'no',
		act: downloading.start,
	}));
	const kept = useKept(keep);
	const items = downloadItem(offersDownload(true, holds), downloading);

	return (
		<section className="account" aria-label={t('account.region')}>
			{config.kind === 'unreachable' && (
				<p className="muted">{t('account.local.unreachable')}</p>
			)}
			{holds === true && kept === 'not-kept' && (
				<p className="muted">{t('account.local.mayClear')}</p>
			)}
			<DownloadAll holds={holds} downloading={downloading} />
			<StatusLine text={t('account.local.line')} title={null} />
			<ActionsMenu slot={slot} name={t('connection.pile')} items={items} />
		</section>
	);
};
