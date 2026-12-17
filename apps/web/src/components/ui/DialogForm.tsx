import '../../styles/dialogs.css';

import { afterThis } from '@skysa/client';
import { type ReactNode, type RefObject, type SyntheticEvent, useEffect, useRef } from 'react';

import { t } from '../../i18n/t.js';
import { Panel } from './Panel.js';

const keepsEnter = (target: EventTarget | null): boolean =>
	(target instanceof HTMLButtonElement && target.getAttribute('role') !== 'radio') ||
	target instanceof HTMLTextAreaElement ||
	(target instanceof HTMLInputElement && (target.type === 'text' || target.type === 'color'));

const FIRST =
	'input[type="number"], input[type="text"], button[role="combobox"], input:checked, [role="radio"][aria-checked="true"]';

const useDialogKeys = (form: RefObject<HTMLFormElement | null>): void => {
	useEffect(() => {
		const element = form.current;
		if (element === null) return undefined;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing) return;
			if (keepsEnter(event.target)) return;
			event.preventDefault();
			element.requestSubmit();
		};
		element.addEventListener('keydown', onKeyDown);
		afterThis(() => {
			if (!element.isConnected) return;
			const first = element.querySelector<HTMLElement>(FIRST);
			first?.focus();
			if (first instanceof HTMLInputElement && first.type !== 'radio') first.select();
		});
		return () => element.removeEventListener('keydown', onKeyDown);
	}, [form]);
};

/**
 * A dialog's form: groups of controls, then Cancel and Apply. Enter applies
 * from any control whose Enter is not its own; the focus starts on the first
 * field or the first choice made. While `busy`, Apply and Enter do nothing.
 */
export const DialogForm = ({
	title,
	applyLabel,
	canApply = true,
	busy = false,
	closesOnApply = true,
	onApply,
	onClose,
	children,
}: Readonly<{
	title: string;
	applyLabel: string;
	canApply?: boolean;
	busy?: boolean;
	closesOnApply?: boolean;
	onApply: () => void;
	onClose: () => void;
	children: ReactNode;
}>) => {
	const form = useRef<HTMLFormElement>(null);
	useDialogKeys(form);
	const ready = canApply && !busy;
	const onSubmit = (event: SyntheticEvent) => {
		event.preventDefault();
		if (!ready) return;
		onApply();
		if (closesOnApply) onClose();
	};
	return (
		<Panel title={title} onClose={onClose}>
			<form
				ref={form}
				className="field-groups"
				noValidate
				aria-busy={busy || undefined}
				onSubmit={onSubmit}
			>
				{children}
				<div className="dialog-actions">
					<button type="button" onClick={onClose}>
						{t('common.cancel')}
					</button>
					<button type="submit" className="primary" disabled={!ready}>
						{applyLabel}
					</button>
				</div>
			</form>
		</Panel>
	);
};
