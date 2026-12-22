import { useState, useSyncExternalStore } from 'react';

import { IconButton } from '../components/ui/IconButton.js';
import { CloseIcon } from '../components/ui/icons.js';
import { t } from '../i18n/t.js';
import { settleEditors } from '../store/heldEdits.js';
import { linkedPictures } from './linkedPictures.js';

/**
 * Said over the canvas while the browser has refused a picture the open
 * drawing links on another host, with the way to load them
 * (docs/decisions/0012-linked-content.md). Loading them loads the page again,
 * so what is held is written first, and nothing is loaded where it could not
 * be; an undo history that the reload would end is said beforehand.
 */
export const LinkedPicturesNotice = ({
	drawing,
	undoable,
	onNotify,
	pictures = linkedPictures,
}: Readonly<{
	drawing: string;
	undoable: boolean;
	onNotify: (message: string) => void;
	pictures?: typeof linkedPictures;
}>) => {
	const refused = useSyncExternalStore(pictures.subscribe, pictures.refused);
	const [loading, setLoading] = useState(false);
	if (!refused) return null;

	const load = async () => {
		setLoading(true);
		const { failing, rejected } = await settleEditors();
		if (failing.length === 0 && rejected === 0 && pictures.load(drawing)) return;
		setLoading(false);
		onNotify(t('editor.linked.failed'));
	};

	return (
		<div className="connect-notice linked-notice" role="status">
			<p className="connect-notice-message">
				{undoable ? t('editor.linked.blockedUndoable') : t('editor.linked.blocked')}
			</p>
			<button
				type="button"
				disabled={loading}
				onClick={() => {
					void load();
				}}
			>
				{t('editor.linked.load')}
			</button>
			<IconButton
				icon={<CloseIcon />}
				label={t('editor.linked.dismiss')}
				onClick={pictures.dismiss}
			/>
		</div>
	);
};
