import { setTimer } from '@skysa/client';
import { useCallback, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { useRegisterSW } from 'virtual:pwa-register/react';

import { t } from '../../i18n/t.js';
import { settleEditors } from '../../store/heldEdits.js';
import { letLeave } from '../../store/leaving.js';
import { Cover } from '../ui/Cover.js';
import { offerUpdate } from './updateWaiting.js';

const SLOW_MS = 10_000;

const reloadPage = () => {
	window.location.reload();
};

const SAID_AFTER_MS = 100;

const Settling = () => {
	const [said, setSaid] = useState(false);
	const sayAfter = useCallback(
		(status: HTMLParagraphElement | null) =>
			status === null
				? undefined
				: setTimer(() => {
						setSaid(true);
					}, SAID_AFTER_MS),
		[]
	);
	return (
		<Cover className="update-cover" blocks>
			<div className="update-prompt" aria-hidden="true">
				<span>{t('shell.update.updating')}</span>
			</div>
			<p ref={sayAfter} role="status" className="visually-hidden">
				{said ? t('shell.update.updating') : ''}
			</p>
		</Cover>
	);
};

/**
 * `registerType: 'prompt'` means a new build never swaps itself in underneath a
 * half-drawn stroke. The user decides when to reload.
 *
 * Its Reload is offered to the window out of date's notice too
 * (`updateWaiting.ts`) while the new worker waits, the bar put aside
 * (Later) or not: a reload past the worker would bring the old build back.
 *
 * `beforeUpdate` is where the sync layer pauses its requests so the new
 * worker can take over at once (`makeWay`, the kit's client's, given by
 * `main.tsx` through `AppFoot`). It says it is updating meanwhile, and
 * if the page has still not reloaded after `SLOW_MS`, what else will do it.
 *
 * Once the new worker has taken over, every window that offered it reloads,
 * not only the one whose Reload was pressed (`onNeedReload`, at
 * vite-plugin-pwa's `controlling`). Each has its open drawing write what it
 * holds first, strokes still waiting on the autosave's pause among them,
 * which the reload would otherwise take with it, as a newer build closing
 * the database does (`settleEditors`). Meanwhile it takes no strokes, and
 * says it is updating, though its bar was put aside, and never that it is
 * slow: the take-over has come, and only the drawing is left to write
 * (`Settling`). The reload follows however that went, a settle that rejects
 * among it, and without the leave prompt that edits not yet in the store hold
 * (`store/leaving.ts`): the page is the new worker's now, which does not serve
 * the old build.
 */
export const UpdatePrompt = ({
	beforeUpdate = () => Promise.resolve(),
	slowAfter = SLOW_MS,
	reload = reloadPage,
}: {
	beforeUpdate?: () => Promise<void>;
	slowAfter?: number;
	reload?: () => void;
}) => {
	const [updating, setUpdating] = useState<'no' | 'asked' | 'slow' | 'settling'>('no');
	const [later, setLater] = useState(false);
	const {
		needRefresh: [needRefresh],
		updateServiceWorker,
	} = useRegisterSW({
		onNeedRefresh: () => {
			setLater(false);
		},
		onNeedReload: () => {
			flushSync(() => {
				setUpdating('settling');
			});
			const leave = () => {
				letLeave();
				reload();
			};
			void settleEditors().then(leave, leave);
		},
	});

	const update = () => {
		setUpdating('asked');
		void beforeUpdate().then(() => updateServiceWorker(true));
	};
	useEffect(() => (needRefresh ? offerUpdate(update) : undefined));

	useEffect(() => {
		if (updating !== 'asked') return undefined;
		return setTimer(() => {
			setUpdating('slow');
		}, slowAfter);
	}, [updating, slowAfter]);

	if (updating === 'settling') return <Settling />;

	if (!needRefresh || (later && updating === 'no')) return null;

	if (updating !== 'no') {
		return (
			<div className="update-prompt" role="status">
				<span>
					{updating === 'slow' ? t('shell.update.slow') : t('shell.update.updating')}
				</span>
			</div>
		);
	}

	return (
		<div className="update-prompt" role="status">
			<span>{t('shell.update.available')}</span>
			<button type="button" onClick={update}>
				{t('common.reload')}
			</button>
			<button type="button" className="ghost" onClick={() => setLater(true)}>
				{t('common.later')}
			</button>
		</div>
	);
};
