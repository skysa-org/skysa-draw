import { t } from '../../i18n/t.js';
import { IconButton } from './IconButton.js';
import { CloseIcon } from './icons.js';

/** What a toast is about: decides the accent, text weight, and ARIA live role. */
export type ToastTone = 'info' | 'success' | 'warning' | 'error';

/**
 * Warnings and errors interrupt a screen reader (`alert`); info and success
 * wait their turn (`status`).
 */
const ROLE: Readonly<Record<ToastTone, 'alert' | 'status'>> = {
	info: 'status',
	success: 'status',
	warning: 'alert',
	error: 'alert',
};

/** Optional action offered alongside the toast's message: an external link or an in-app button. */
export type ToastAction =
	Readonly<{ label: string; url: string }> | Readonly<{ label: string; onChoose: () => void }>;

export interface ToastProps {
	/** What happened, in the user's words. */
	readonly message: string;
	readonly tone: ToastTone;
	/** Optional follow-up action or link. */
	readonly action?: ToastAction;
	readonly onDismiss: () => void;
}

/**
 * A single notification card in the stacked toast host (`notices.tsx`).
 * Mirrors skysa-notes' `Toast`: leading-edge tone accent, `role="alert"` for
 * warnings/errors and `role="status"` for info/success, optional action
 * button/link, and a 44 px `×` dismiss button.
 */
export const Toast = ({ message, tone, action, onDismiss }: ToastProps) => (
	<div className="toast" data-toast-tone={tone} role={ROLE[tone]}>
		<span className="toast-message">{message}</span>
		{action !== undefined && 'url' in action && (
			<a className="toast-action" href={action.url} rel="noreferrer">
				{action.label}
			</a>
		)}
		{action !== undefined && 'onChoose' in action && (
			<button
				type="button"
				className="toast-action"
				onClick={() => {
					onDismiss();
					action.onChoose();
				}}
			>
				{action.label}
			</button>
		)}
		<IconButton
			icon={<CloseIcon />}
			label={t('common.dismiss')}
			className="toast-close"
			onClick={onDismiss}
		/>
	</div>
);
