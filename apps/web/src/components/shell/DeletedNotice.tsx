import { setTimer } from '@skysa/client';
import { useCallback, useState } from 'react';

import { t } from '../../i18n/t.js';
import { IconButton } from '../ui/IconButton.js';
import { CloseIcon } from '../ui/icons.js';

/**
 * How long a delete can be taken back from here: long enough to notice the
 * drawing has gone and reach for the button (skysa-notes' `UNDO_WINDOW_MS`).
 * After it the drawing is only as deleted as sync has made it, but nothing on
 * screen offers it back.
 */
export const UNDO_WINDOW_MS = 10_000;

/**
 * "Deleted", with the way back (docs/ARCHITECTURE.md §7, "Folders"; skysa-notes'
 * `DeletedNotice`). A status, not an alert, and it takes no focus: the user
 * deleted on purpose and is already doing the next thing. It is in the tab
 * order for whoever wants it, and the clock stops while a mouse rests on it or
 * the focus is in it, since a button that vanishes as it is reached for is
 * worse than none. A touch is not a pointer resting anywhere, so only a mouse
 * holds it. `keep` holds it until it is dismissed: for an undo that failed,
 * whose notice is the only copy of what was deleted. With no `onUndo` it only
 * says something (`KeptNotice`).
 */
export const DeletedNotice = ({
	message,
	error,
	onUndo,
	onDismiss,
	keep = false,
}: Readonly<{
	message: string;
	error?: string | undefined;
	onUndo?: () => void;
	onDismiss: () => void;
	keep?: boolean;
}>) => {
	const [hovered, setHovered] = useState(false);
	const [focused, setFocused] = useState(false);
	const held = keep || hovered || focused;
	const clock = useCallback(
		(notice: HTMLDivElement | null) =>
			held || notice === null ? undefined : setTimer(onDismiss, UNDO_WINDOW_MS),
		[held, onDismiss]
	);
	return (
		<div
			ref={clock}
			className={`connect-notice deleted-notice${error === undefined ? '' : ' connect-notice-error'}`}
			role="status"
			onPointerEnter={(event) => {
				if (event.pointerType === 'mouse') setHovered(true);
			}}
			onPointerLeave={() => setHovered(false)}
			onFocus={() => setFocused(true)}
			onBlur={() => setFocused(false)}
		>
			<p className="connect-notice-message">{error ?? message}</p>
			{onUndo !== undefined && (
				<button type="button" onClick={onUndo}>
					{t('shell.deleted.undo')}
				</button>
			)}
			<IconButton
				icon={<CloseIcon />}
				label={t('shell.deleted.dismiss')}
				onClick={onDismiss}
			/>
		</div>
	);
};
