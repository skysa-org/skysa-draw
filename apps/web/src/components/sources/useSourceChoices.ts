import { answer, type ApiClient, useInstanceConfig } from '@skysa/client';

import { t } from '../../i18n/t.js';
import { LOCAL_CONNECTION_ID } from '../../store/db.js';
import { useConnectedSources } from '../../store/hooks.js';
import { isLiveSource } from '../../store/rowStates.js';
import { anyConnected, CONNECT_FIRST_LABEL, CONNECTABLE, inOrder } from '../../sync/account.js';

/**
 * What the sources offer: the sources in the order they are shown, and the
 * providers another account can be connected from.
 */
export const useSourceChoices = (
	client: Pick<ApiClient, 'config' | 'startConnect' | 'checkConnectCode'>
) => {
	const sources = useConnectedSources();
	const config = useInstanceConfig(client);

	const settings = answer(config);
	const offerable =
		settings?.providers.filter((provider) => CONNECTABLE.includes(provider)) ?? [];

	const ordered = inOrder(sources ?? []);

	return {
		ordered,
		offerable,
		gate: settings?.connectGate,
		live: ordered.some(
			(source) => source.connectionId !== LOCAL_CONNECTION_ID && isLiveSource(source)
		),
		first: !anyConnected(ordered),
		connectLabel: anyConnected(ordered) ? t('sources.connectAnother') : CONNECT_FIRST_LABEL,
		nothingToShow: sources === undefined || (sources.length === 0 && offerable.length === 0),
	};
};
