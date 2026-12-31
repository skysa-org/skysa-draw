import { type ReactNode, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

import { t } from '../../i18n/t.js';
import { subscribeTabState, tabState } from '../../store/staleTab.js';

/**
 * The app, and in front of it the two things `store/staleTab.ts` can have to
 * say. Separate from `UpdatePrompt`, which offers a new build the user may
 * decline: neither of these can be put off, because in both the store under the
 * app is not there to read or write.
 *
 * Out of date blocks rather than asks. The connection is closed for good, so
 * every save from here on fails, and an editor that still took strokes would be
 * taking edits it cannot keep. The app underneath is made inert rather than
 * unmounted, so what was on screen can still be seen behind the notice.
 *
 * Inert also stops interaction, and the user may still need to export a drawing
 * whose last edits could not reach the store. So the notice can be put aside
 * for that: the app comes back, usable for exporting, under a bar that goes on
 * saying it cannot save.
 *
 * The notice is an `alertdialog` with no way out — no Cancel, no Escape — since
 * Reload cannot be put off; Reload is the primary action and takes the focus.
 */
const StaleDialog = ({
	onReload,
	onExportFirst,
}: Readonly<{
	onReload: () => void;
	onExportFirst: () => void;
}>) => {
	const titleId = useId();
	const textId = useId();
	const dialogRef = useRef<HTMLDivElement>(null);
	const reloadRef = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		reloadRef.current?.focus();
	}, []);

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key === 'Tab') {
				const element = dialogRef.current;
				if (element === null) return;
				const buttons = [...element.querySelectorAll<HTMLElement>('button:not(:disabled)')];
				if (buttons.length === 0) return;
				const at = buttons.indexOf(document.activeElement as HTMLElement);
				const from = at === -1 && event.shiftKey ? 0 : at;
				const next = (from + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
				event.preventDefault();
				event.stopPropagation();
				buttons[next]?.focus();
				return;
			}
			// Block window-level editor/viewport shortcuts while the stale-tab
			// alertdialog is up, while still allowing Enter/Space to activate the
			// focused dialog button.
			const inDialog =
				dialogRef.current !== null &&
				event.target instanceof Node &&
				dialogRef.current.contains(event.target);
			event.stopPropagation();
			if (!inDialog || (event.key !== 'Enter' && event.key !== ' ')) {
				event.preventDefault();
			}
		};
		window.addEventListener('keydown', onKey, true);
		return () => {
			window.removeEventListener('keydown', onKey, true);
		};
	}, []);

	return createPortal(
		<div className="stale-modal-backdrop">
			<div
				ref={dialogRef}
				className="stale-modal"
				role="alertdialog"
				aria-modal="true"
				aria-labelledby={titleId}
				aria-describedby={textId}
			>
				<h2 id={titleId}>{t('shell.staleTab.title')}</h2>
				<p id={textId}>{t('shell.staleTab.text')}</p>
				<div className="stale-modal-actions">
					<button type="button" onClick={onExportFirst}>
						{t('shell.staleTab.exportFirst')}
					</button>
					<button ref={reloadRef} type="button" className="primary" onClick={onReload}>
						{t('common.reload')}
					</button>
				</div>
			</div>
		</div>,
		document.body
	);
};

export const StaleTabGate = ({
	children,
	reload = () => {
		window.location.reload();
	},
}: Readonly<{
	children: ReactNode;
	/** Injected for tests: jsdom has no navigation. */
	reload?: () => void;
}>) => {
	const state = useSyncExternalStore(subscribeTabState, tabState);
	const [rescuing, setRescuing] = useState(false);
	const blocked = state === 'stale' && !rescuing;

	return (
		<>
			<div className="tab-gate" inert={blocked}>
				{children}
			</div>
			{state === 'stale' && rescuing && (
				<div className="update-prompt tab-stale-bar" role="alert">
					<span>{t('shell.staleTab.cannotSave')}</span>
					<button type="button" className="primary" onClick={reload}>
						{t('common.reload')}
					</button>
				</div>
			)}
			{blocked && (
				<StaleDialog
					onReload={reload}
					onExportFirst={() => {
						setRescuing(true);
					}}
				/>
			)}
			{state === 'waiting' && (
				<div className="update-prompt" role="status">
					<span>{t('shell.staleTab.waiting')}</span>
				</div>
			)}
		</>
	);
};
