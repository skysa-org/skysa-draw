import '../../styles/dialogs.css';

import { type ReactNode, useEffect, useRef } from 'react';

import { t } from '../../i18n/t.js';
import { Panel } from './Panel.js';
import { PanelHost } from './PanelHost.js';

export interface ConfirmDialogProps {
	readonly open: boolean;
	readonly placement: 'sheet' | 'drawer';
	readonly title: string;
	readonly message: ReactNode;
	readonly confirmLabel: string;
	readonly tone?: 'primary' | 'danger';
	readonly busy?: boolean;
	readonly onConfirm: () => void;
	readonly onCancel: () => void;
}

const ConfirmBody = ({
	title,
	message,
	confirmLabel,
	tone,
	busy,
	onConfirm,
	onCancel,
}: Omit<ConfirmDialogProps, 'open' | 'placement'>) => {
	const confirmRef = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		// After PanelHost's mount focus on the dialog container, move focus to
		// the action button so Enter confirms and Escape cancels.
		queueMicrotask(() => {
			if (confirmRef.current?.isConnected === true) confirmRef.current.focus();
		});
	}, []);

	return (
		<Panel title={title} onClose={busy === true ? undefined : onCancel}>
			<div className="field-groups" aria-busy={busy === true ? true : undefined}>
				<p className="confirm-message">{message}</p>
				<div className="dialog-actions">
					<button type="button" disabled={busy} onClick={onCancel}>
						{t('common.cancel')}
					</button>
					<button
						ref={confirmRef}
						type="button"
						className={tone}
						disabled={busy}
						onClick={onConfirm}
					>
						{confirmLabel}
					</button>
				</div>
			</div>
		</Panel>
	);
};

/**
 * A modal confirmation dialog over the canvas (`PanelHost` with `modal` and
 * `role="alertdialog"`): traps Tab focus, suspends canvas shortcuts, supports
 * Escape to cancel, and disables dismissal while an async action is `busy`.
 */
export const ConfirmDialog = ({
	open,
	placement,
	title,
	message,
	confirmLabel,
	tone = 'primary',
	busy = false,
	onConfirm,
	onCancel,
}: ConfirmDialogProps) => (
	<PanelHost
		placement={placement}
		open={open}
		modal
		role="alertdialog"
		busy={busy}
		onClose={onCancel}
		label={title}
	>
		<ConfirmBody
			title={title}
			message={message}
			confirmLabel={confirmLabel}
			tone={tone}
			busy={busy}
			onConfirm={onConfirm}
			onCancel={onCancel}
		/>
	</PanelHost>
);
