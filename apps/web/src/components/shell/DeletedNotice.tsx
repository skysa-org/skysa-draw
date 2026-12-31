import { setTimer } from '@skysa/client';
import { useCallback, useRef, useState } from 'react';

import { t } from '../../i18n/t.js';
import { IconButton } from '../ui/IconButton.js';
import { CloseIcon } from '../ui/icons.js';
import { useBothRefs } from '../ui/MenuList.js';
import { usePressAway } from '../ui/usePressAway.js';

/**
 * How long a delete can be taken back from here: long enough to notice the
 * drawing has gone and reach for the button (skysa-notes' `UNDO_WINDOW_MS`).
 * After it the drawing is only as deleted as sync has made it, but nothing on
 * screen offers it back.
 */
export const UNDO_WINDOW_MS = 10_000;

/**
 * "Deleted", with the way back (docs/ARCHITECTURE.md §7, "Folders"; skysa-notes'
 * `DeletedNotice`). Sits in `.toast-stack` as a plain card (`role="status"`)
 * while offering Undo, and switches to `role="alert"` with `data-toast-tone="error"`
 * and no auto-dismiss timer when `error` is present or `keep` is true.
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
	const card = useRef<HTMLDivElement>(null);
	const [hovered, setHovered] = useState(false);
	const [focused, setFocused] = useState(false);
	const isError = error !== undefined;
	const held = keep || isError || hovered || focused;
	const clock = useCallback(
		(notice: HTMLDivElement | null) =>
			held || notice === null ? undefined : setTimer(onDismiss, UNDO_WINDOW_MS),
		[held, onDismiss]
	);
	const ref = useBothRefs(card, clock);
	usePressAway([card], onDismiss, !keep && !isError, { ignoreDialogs: true });
	return (
		<div
			ref={ref}
			className="toast deleted-notice"
			data-toast-tone={isError ? 'error' : undefined}
			role={isError ? 'alert' : 'status'}
			onPointerEnter={(event) => {
				if (event.pointerType === 'mouse') setHovered(true);
			}}
			onPointerLeave={() => setHovered(false)}
			onFocus={() => setFocused(true)}
			onBlur={() => setFocused(false)}
		>
			<p className="toast-message">{error ?? message}</p>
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
