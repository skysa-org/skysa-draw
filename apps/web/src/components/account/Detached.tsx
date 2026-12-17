import { answer, type Asked, type InstanceConfig } from '@skysa/client';

import { t } from '../../i18n/t.js';
import type { SyncStateRecord } from '../../store/db.js';
import type { Unsynced } from '../../store/unsynced.js';
import { CONNECTABLE, sourceName, UNKNOWN_LABEL } from '../../sync/account.js';
import { ConnectButton } from '../sources/connect/ConnectButton.js';
import type { AccountSlot } from '../sources/SourcePanel.js';
import type { Client } from './clients.js';
import { DetachedSource } from './DetachedSource.js';
import { ActionsMenu } from './PanelMenus.js';

interface DetachedProps {
	readonly client: Client;
	readonly config: Asked<InstanceConfig>;
	readonly bound: SyncStateRecord;
	readonly download: (listed: Unsynced) => Promise<void>;
	readonly onReleased: () => void;
	readonly notice: string | null;
	readonly returnTo: string;
	readonly navigate?: (url: string) => void;
	readonly slot?: AccountSlot;
}

/**
 * The panel of a detached source (`DetachedSource`), given the two things only
 * this module can make for it: the way to connect its account again, and the
 * list of the other sources.
 *
 * Reconnecting is the ordinary connect flow, for the provider this source was
 * at, and offered only where the server offers that. Whether what comes back is
 * this source's account is decided when it is bound (`bindConnection`): the
 * same one takes these rows up, and any other is simply another source, with
 * these left exactly where they are.
 */
export const Detached = ({
	client,
	config,
	bound,
	download,
	onReleased,
	notice,
	returnTo,
	navigate,
	slot,
}: Readonly<DetachedProps>) => {
	const settings = answer(config);
	const provider = bound.provider;
	const reconnectable =
		provider !== undefined &&
		CONNECTABLE.includes(provider) &&
		settings?.providers.includes(provider) === true;
	return (
		<>
			<ActionsMenu slot={slot} name={sourceName(bound) ?? UNKNOWN_LABEL} items={[]} />
			<DetachedSource
				bound={bound}
				download={download}
				onReleased={onReleased}
				notice={notice}
				reconnect={
					reconnectable && (
						<ConnectButton
							client={client}
							provider={provider}
							returnTo={returnTo}
							{...(navigate === undefined ? {} : { navigate })}
						>
							{t('account.reconnect.detached')}
						</ConnectButton>
					)
				}
			/>
		</>
	);
};
