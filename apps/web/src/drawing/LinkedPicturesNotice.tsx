import { useRef, useState, useSyncExternalStore } from 'react';

import { IconButton } from '../components/ui/IconButton.js';
import { CloseIcon } from '../components/ui/icons.js';
import { focusBack } from '../components/ui/useFocusReturn.js';
import { t } from '../i18n/t.js';
import { settleEditors } from '../store/heldEdits.js';
import { linkedPictures } from './linkedPictures.js';

type NoticeProps = Readonly<{
	drawing: string;
	undoable: boolean;
	onNotify: (message: string) => void;
	pictures?: typeof linkedPictures;
}>;

const Card = ({ drawing, undoable, onNotify, pictures = linkedPictures }: NoticeProps) => {
	const card = useRef<HTMLDivElement>(null);
	const cameFrom = useRef<EventTarget | null>(null);
	const [loading, setLoading] = useState(false);

	const load = async () => {
		if (loading) return;
		setLoading(true);
		const { failing, rejected } = await settleEditors();
		if (card.current === null) return;
		const saved = failing.length === 0 && rejected === 0;
		const answer = saved ? await pictures.load(drawing) : 'refused';
		setLoading(false);
		if (answer === 'refused') onNotify(t('editor.linked.failed'));
	};

	const dismiss = () => {
		const canvas = card.current?.parentElement?.querySelector('[role="region"]');
		const from = cameFrom.current;
		focusBack(from instanceof Element && from.isConnected ? from : canvas);
		pictures.dismiss();
	};

	return (
		<div
			ref={card}
			className="connect-notice linked-notice"
			role="status"
			onFocus={(event) => {
				if (!event.currentTarget.contains(event.relatedTarget))
					cameFrom.current = event.relatedTarget;
			}}
		>
			<p className="connect-notice-message">
				{undoable ? t('editor.linked.blockedUndoable') : t('editor.linked.blocked')}
			</p>
			<button
				type="button"
				aria-disabled={loading}
				onClick={() => {
					void load();
				}}
			>
				{t('editor.linked.load')}
			</button>
			<IconButton icon={<CloseIcon />} label={t('editor.linked.dismiss')} onClick={dismiss} />
		</div>
	);
};

/**
 * Said over the canvas while the browser has refused a picture the open
 * drawing links on another host, with the way to load them
 * (docs/decisions/0012-linked-content.md). Loading them loads the page again,
 * so what is held is written first, and nothing is loaded where it could not
 * be, or where the drawing was left meanwhile; an undo history that the
 * reload would end is said beforehand. Put away, it gives the focus back.
 */
export const LinkedPicturesNotice = (props: NoticeProps) => {
	const { drawing, pictures = linkedPictures } = props;
	const refused = useSyncExternalStore(pictures.subscribe, pictures.refused);
	return refused ? <Card key={drawing} {...props} /> : null;
};
