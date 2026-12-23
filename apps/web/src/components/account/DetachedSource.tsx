import { useLiveQuery } from 'dexie-react-hooks';
import { type ReactNode, useCallback, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { t } from '../../i18n/t.js';
import { type MoveOutcome, moveUnsyncedTo, releaseConnection } from '../../store/connection.js';
import { useDb } from '../../store/database.js';
import { drawingRef, type SyncStateRecord } from '../../store/db.js';
import { holdsTextFor } from '../../store/detached.js';
import { downloadProblem, hasUnsentDownload } from '../../store/exportDrawings.js';
import { settleEditors } from '../../store/heldEdits.js';
import { useConnectedSources } from '../../store/hooks.js';
import { titleShown } from '../../store/titles.js';
import { countOf, isEmpty, seenIn, type Unsynced, unsyncedIn } from '../../store/unsynced.js';
import { PROVIDER_LABELS, sourceName, UNKNOWN_LABEL } from '../../sync/account.js';
import { focusLost } from '../ui/useFocusReturn.js';
import { MoveUnsent, otherLiveSources } from './MoveUnsent.js';
import { Question, QuestionActions } from './Question.js';

interface DetachedSourceProps {
	readonly bound: SyncStateRecord;
	readonly reconnect: ReactNode;
	readonly download: (listed: Unsynced) => Promise<void>;
	readonly onReleased?: () => void;
	readonly notice?: string | null;
}

const alsoGoing = (unsynced: Unsynced): string | null => {
	const parts = [
		...(unsynced.renames.length > 0
			? [t('unsent.counted.renames', { count: unsynced.renames.length })]
			: []),
		...(unsynced.deletes.length > 0
			? [t('unsent.counted.deletes', { count: unsynced.deletes.length })]
			: []),
		...(unsynced.folders.length > 0
			? [t('unsent.counted.folders', { count: unsynced.folders.length })]
			: []),
		...(unsynced.rmdirs.length > 0
			? [t('unsent.counted.folderDeletes', { count: unsynced.rmdirs.length })]
			: []),
		...(unsynced.files.length > 0
			? [t('unsent.counted.filesNotUploaded', { count: unsynced.files.length })]
			: []),
	];
	return parts.length === 0
		? null
		: t('unsent.detached.alsoGoing', { list: parts.join(t('account.paths.separator')) });
};

const stillOwed = (unsynced: Unsynced, bound: SyncStateRecord): string | null => {
	const count = unsynced.deletes.length;
	if (count === 0) return null;
	return bound.provider === undefined
		? t('unsent.detached.stillOwedUnknown', { count })
		: t('unsent.detached.stillOwed', { count, provider: PROVIDER_LABELS[bound.provider] });
};

const heldBack = (): string => t('unsent.detached.heldBack');

const wentAs = (outcome: MoveOutcome): string | null => {
	switch (outcome) {
		case 'detached':
			return t('unsent.detached.movedAs.kept');
		case 'holding':
			return heldBack();
		case 'reconnected':
			return t('unsent.detached.movedAs.reconnected');
		case 'no-target':
			return t('unsent.detached.movedAs.noTarget');
		case 'unverified':
			return t('unsent.detached.movedAs.unverified');
		case 'nothing-to-move':
			return t('unsent.detached.movedAs.nothing');
		case 'released':
			return null;
	}
};

const question = (unsynced: Unsynced): string => {
	if (isEmpty(unsynced)) return t('unsent.detached.remove');
	if (unsynced.drawings.length === 0) return t('unsent.discard.unsentOnly');
	return unsynced.drawings.length === 1
		? t('unsent.detached.discardDrawing')
		: t('unsent.detached.discardDrawings', { count: unsynced.drawings.length });
};

const DiscardConfirm = ({
	listed,
	busy,
	download,
	onDiscard,
	onCancel,
}: Readonly<{
	listed: Unsynced;
	busy: boolean;
	download: (listed: Unsynced) => void;
	onDiscard: () => void;
	onCancel: () => void;
}>) => (
	<Question
		className="account-confirm"
		label={t('unsent.discard.forGood')}
		onClose={onCancel}
		busy={busy}
	>
		<p className="muted">{question(listed)}</p>
		{listed.drawings.length > 0 && (
			<ul aria-label={t('unsent.detached.toDiscard')}>
				{listed.drawings.map((drawing) => (
					<li key={drawingRef(drawing)}>{titleShown(drawing.title)}</li>
				))}
			</ul>
		)}
		{alsoGoing(listed) !== null && <p className="muted">{alsoGoing(listed)}</p>}
		{!isEmpty(listed) && <p>{t('unsent.detached.nowhereElse')}</p>}
		<QuestionActions
			primary={
				<button type="button" className="danger" disabled={busy} onClick={onDiscard}>
					{isEmpty(listed)
						? t('unsent.detached.removeButton')
						: t('unsent.discard.forGood')}
				</button>
			}
		>
			<button
				type="button"
				disabled={busy || !hasUnsentDownload(listed)}
				onClick={() => {
					download(listed);
				}}
			>
				{t('unsent.discard.downloadFirst')}
			</button>
		</QuestionActions>
	</Question>
);

export const DetachedSource = ({
	bound,
	reconnect,
	download,
	onReleased,
	notice = null,
}: DetachedSourceProps) => {
	const database = useDb();
	const connectionId = bound.connectionId;
	const unsynced = useLiveQuery(
		() => unsyncedIn(database, connectionId),
		[database, connectionId]
	);
	const others = useConnectedSources();
	const targets = otherLiveSources(others, connectionId);
	const [listed, setListed] = useState<Unsynced | null>(null);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);

	const openButton = useRef<HTMLButtonElement>(null);
	const panel = useRef<HTMLElement>(null);

	const name = sourceName(bound) ?? UNKNOWN_LABEL;
	const held = unsynced === undefined ? undefined : countOf(unsynced);

	const save = (shown: Unsynced) => {
		setProblem(null);
		void download(shown).catch((error: unknown) => {
			setProblem(downloadProblem(error));
		});
	};

	const ask = () => {
		setBusy(true);
		setProblem(null);
		void settleEditors()
			.then(async (settled) => {
				if (holdsTextFor(settled, connectionId)) {
					setProblem(t('unsent.cannotList'));
					return;
				}
				setListed(await unsyncedIn(database, connectionId));
			})
			.catch(() => {
				setProblem(t('unsent.detached.notDiscarded'));
			})
			.finally(() => {
				setBusy(false);
			});
	};

	const close = useCallback(() => {
		flushSync(() => {
			setBusy(false);
			setListed(null);
		});
		const here = focusLost() || panel.current?.contains(document.activeElement) === true;
		if (here) openButton.current?.focus();
	}, []);

	const move = (shown: Unsynced, target: string) => {
		setBusy(true);
		setProblem(null);
		void settleEditors()
			.then(async (settled) => {
				if (holdsTextFor(settled, connectionId)) {
					setProblem(t('unsent.detached.cannotMove'));
					return;
				}
				const outcome = await moveUnsyncedTo(database, {
					connectionId,
					target,
					seen: seenIn(shown),
					holding: new Set(settled.failing),
				});
				if (outcome === 'released') onReleased?.();
				setProblem(wentAs(outcome));
			})
			.catch(() => {
				setProblem(t('unsent.detached.notMoved'));
			})
			.finally(() => {
				setBusy(false);
			});
	};

	const discard = (shown: Unsynced) => {
		setBusy(true);
		setProblem(null);
		void settleEditors()
			.then((settled) =>
				releaseConnection(database, {
					connectionId,
					unsynced: 'discard',
					seen: seenIn(shown),
					holding: new Set(settled.failing),
				})
			)
			.then((outcome) => {
				if (outcome === 'detached') setProblem(t('unsent.detached.discardedAs.kept'));
				if (outcome === 'holding') setProblem(heldBack());
				if (outcome === 'reconnected') {
					setProblem(t('unsent.detached.discardedAs.reconnected'));
				}
				if (outcome === 'released') onReleased?.();
			})
			.catch(() => {
				setProblem(t('unsent.detached.notDiscarded'));
			})
			.finally(close);
	};

	return (
		<section ref={panel} className="account" aria-label={t('unsent.detached.panel')}>
			<p>{t('unsent.detached.title', { source: name })}</p>
			{held !== undefined && (
				<p className="muted">
					{held === 0
						? t('unsent.detached.nothingWaiting')
						: t('unsent.detached.waiting', { count: held })}{' '}
					{t('unsent.detached.restRemoved')}
				</p>
			)}
			{unsynced !== undefined && stillOwed(unsynced, bound) !== null && (
				<p className="muted">{stillOwed(unsynced, bound)}</p>
			)}
			{bound.provider === undefined && (
				<p className="muted">{t('unsent.detached.unknownAccount')}</p>
			)}
			{(problem ?? notice) !== null && (
				<p className="muted" role="alert">
					{problem ?? notice}
				</p>
			)}
			{reconnect}
			{listed === null && unsynced !== undefined && !isEmpty(unsynced) && (
				<MoveUnsent
					listed={unsynced}
					from={name}
					targets={targets}
					busy={busy}
					disabled={false}
					onMove={(target, shown) => {
						move(shown, target);
					}}
				/>
			)}
			<button
				type="button"
				disabled={unsynced === undefined || !hasUnsentDownload(unsynced)}
				onClick={() => {
					if (unsynced !== undefined) save(unsynced);
				}}
			>
				{t('unsent.detached.download')}
			</button>
			{listed === null ? (
				<button
					ref={openButton}
					type="button"
					className="ghost"
					disabled={busy}
					onClick={ask}
				>
					{t('unsent.detached.discard')}
				</button>
			) : (
				<DiscardConfirm
					listed={listed}
					busy={busy}
					download={save}
					onDiscard={() => {
						discard(listed);
					}}
					onCancel={close}
				/>
			)}
		</section>
	);
};
