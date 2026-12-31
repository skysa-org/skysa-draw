import { useSyncExternalStore } from 'react';

import { t } from '../../i18n/t.js';
import { useConnectedSources } from '../../store/hooks.js';
import { keptElsewhere } from '../../store/keptElsewhere.js';
import { tabName } from '../../sync/sourceNames.js';
import { Toast } from '../ui/Toast.js';

/**
 * Where edits went that were kept in a source other than the one showing, once
 * the editor has gone back to the library: routed through `Toast` with warning
 * tone and no auto-dismiss timer, one drawing at a time until dismissed.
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
		<Toast
			message={t('shell.keptElsewhere', {
				title: each.title === '' ? t('drawings.untitled') : each.title,
				source: tabName(source, sources),
			})}
			tone="warning"
			onDismiss={() => keptElsewhere.dismiss(each)}
		/>
	);
};
