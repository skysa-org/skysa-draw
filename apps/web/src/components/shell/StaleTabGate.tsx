import { useId, useRef, useState, useSyncExternalStore } from 'react';

import { useFocusOnMount } from '../../hooks/useFocusOnMount.js';
import { t } from '../../i18n/t.js';
import { subscribeTabState, tabState } from '../../store/staleTab.js';
import { Cover } from '../ui/Cover.js';
import { updateWaiting } from './updateWaiting.js';

const Blocked = ({ reload, putAside }: { reload: () => void; putAside: () => void }) => {
	const notice = useRef<HTMLDivElement>(null);
	const said = useId();

	useFocusOnMount(notice);

	return (
		<Cover className="tab-gate" blocks>
			<div
				ref={notice}
				className="tab-gate-card"
				role="alertdialog"
				aria-modal="true"
				aria-labelledby={said}
				tabIndex={-1}
			>
				<p id={said}>{t('shell.staleTab.text')}</p>
				<div className="tab-gate-actions">
					<button type="button" onClick={putAside}>
						{t('shell.staleTab.notYet')}
					</button>
					<button type="button" className="primary" onClick={reload}>
						{t('common.reload')}
					</button>
				</div>
			</div>
		</Cover>
	);
};

export const StaleTabGate = ({
	reload = () => {
		window.location.reload();
	},
}: {
	reload?: () => void;
}) => {
	const state = useSyncExternalStore(subscribeTabState, tabState);
	const [putAside, setPutAside] = useState(false);
	const reloading = () => {
		(updateWaiting() ?? reload)();
	};

	return (
		<>
			{state === 'stale' && !putAside && (
				<Blocked
					reload={reloading}
					putAside={() => {
						setPutAside(true);
					}}
				/>
			)}
			{state === 'stale' && putAside && (
				<div className="update-prompt" role="alert">
					<span>{t('shell.staleTab.cannotSave')}</span>
					<button type="button" onClick={reloading}>
						{t('common.reload')}
					</button>
				</div>
			)}
			<p role="status" className="visually-hidden">
				{state === 'waiting' ? t('shell.staleTab.waiting') : ''}
			</p>
			{state === 'waiting' && (
				<div className="update-prompt" aria-hidden="true">
					<span>{t('shell.staleTab.waiting')}</span>
				</div>
			)}
		</>
	);
};
