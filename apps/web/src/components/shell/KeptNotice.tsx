import { useSyncExternalStore } from 'react';

import { t } from '../../i18n/t.js';
import { useConnectedSources } from '../../store/hooks.js';
import { type KeptElsewhere, keptElsewhere } from '../../store/keptElsewhere.js';
import { tabName } from '../../sync/sourceNames.js';
import { DeletedNotice } from './DeletedNotice.js';

const dismiss = () => {
	keptElsewhere.set(undefined);
};

const Named = ({ title, connectionId }: KeptElsewhere) => {
	const sources = useConnectedSources() ?? [];
	const source = sources.find((each) => each.connectionId === connectionId);
	if (source === undefined) return null;
	return (
		<DeletedNotice
			message={t('shell.keptElsewhere', { title, source: tabName(source, sources) })}
			onDismiss={dismiss}
		/>
	);
};

/**
 * Where edits went that were kept in a source other than the one showing, once
 * the editor has gone back to the library: the card a delete is told on, with
 * nothing to undo.
 */
export const KeptNotice = () => {
	const kept = useSyncExternalStore(keptElsewhere.subscribe, keptElsewhere.get);
	return kept === undefined ? null : <Named {...kept} />;
};
