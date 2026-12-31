import { type MouseEvent, type ReactNode, useRef } from 'react';

import { t } from '../../i18n/t.js';
import { IconButton } from './IconButton.js';
import { CloseIcon } from './icons.js';
import { useShownNotices } from './notices.js';
import { usePressAway } from './usePressAway.js';

/** What a toast is about: decides its accent bar, tint, weight, and live-region role. */
export type ToastTone = 'success' | 'warning' | 'error';

const ROLE: Record<ToastTone, 'alert' | 'status'> = {
	success: 'status',
	warning: 'alert',
	error: 'alert',
};

/** Optional link or button offered beside a toast's message. */
export type ToastAction =
	Readonly<{ label: string; url: string }> | Readonly<{ label: string; onChoose: () => void }>;

const keepFocus = (event: MouseEvent): void => {
	event.preventDefault();
};

export interface ToastProps {
	readonly message: string;
	readonly tone: ToastTone;
	readonly action?: ToastAction | undefined;
	readonly onDismiss: () => void;
}

/**
 * A floating notice card over the shell: no auto-dismiss timer, dismissed by
 * its close button or a pointer press outside it (ignoring modal dialogs).
 */
export const Toast = ({ message, tone, action, onDismiss }: ToastProps) => {
	const card = useRef<HTMLDivElement>(null);

	usePressAway([card], onDismiss, true, { ignoreModals: true });

	return (
		<div ref={card} className="toast" data-toast-tone={tone} role={ROLE[tone]}>
			<p className="toast-message">{message}</p>
			{action !== undefined && 'url' in action && (
				<a className="toast-action" href={action.url} rel="noreferrer">
					{action.label}
				</a>
			)}
			{action !== undefined && 'onChoose' in action && (
				<button
					type="button"
					className="toast-action"
					onMouseDown={keepFocus}
					onClick={() => {
						onDismiss();
						action.onChoose();
					}}
				>
					{action.label}
				</button>
			)}
			<IconButton icon={<CloseIcon />} label={t('common.dismiss')} onClick={onDismiss} />
		</div>
	);
};

/** The single stack of floating notices above `AppFoot`. */
export const ToastStack = ({ children }: Readonly<{ children?: ReactNode }>) => {
	const { passing, staying, dismissPassing, dismissStaying } = useShownNotices();
	return (
		<div className="toast-stack">
			{passing !== null && (
				<Toast
					message={passing.message}
					tone={passing.tone}
					action={passing.action}
					onDismiss={dismissPassing}
				/>
			)}
			{staying !== null && (
				<Toast
					message={staying.message}
					tone={staying.tone}
					action={staying.action}
					onDismiss={dismissStaying}
				/>
			)}
			{children}
		</div>
	);
};
