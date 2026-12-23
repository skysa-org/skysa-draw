import { useSyncExternalStore } from 'react';

import { t } from '../../i18n/t.js';
import { useConnectedSources } from '../../store/hooks.js';
import { keptElsewhere } from '../../store/keptElsewhere.js';
import { tabName } from '../../sync/sourceNames.js';
import { DeletedNotice } from './DeletedNotice.js';

/**
 * Where edits went that were kept in a source other than the one showing, once
 * the editor has gone back to the library: the card a delete is told on, with
 * nothing to undo. One drawing at a time, and each until it is dismissed: the
 * tab is usually in the background as it comes, so a clock would run unseen.
 */
export const KeptNotice = () => {
	const kept = useSyncExternalStore(keptElsewhere.subscribe, keptElsewhere.get);
	const sources = useConnectedSources() ?? [];
	const [first] = kept.flatMap((each) => {
		const source = sources.find(({ connectionId }) => connectionId === each.connectionId);
		return source === undefined ? [] : [{ each, source }];
	});
	if (first === undefined) return null;
	const { each, source } = first;
	return (
		<DeletedNotice
			message={t('shell.keptElsewhere', {
				title: each.title === '' ? t('drawings.untitled') : each.title,
				source: tabName(source, sources),
			})}
			keep
			onDismiss={() => keptElsewhere.dismiss(each)}
		/>
	);
};
