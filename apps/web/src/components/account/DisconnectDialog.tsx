import { type ReactNode, useState } from 'react';

import { t } from '../../i18n/t.js';
import type { ConnectedSource } from '../../store/connection.js';
import { type DrawingRecord, drawingRef } from '../../store/db.js';
import { downloadProblem, hasUnsentDownload } from '../../store/exportDrawings.js';
import { titleShown } from '../../store/titles.js';
import { countedFolders, countOf, isEmpty, type Unsynced } from '../../store/unsynced.js';
import type { UnsentAnswer } from '../../sync/account.js';
import { canMove, leftBehind, MoveUnsent } from './MoveUnsent.js';
import { Question, QuestionActions } from './Question.js';

const NAMED = 5;

interface DisconnectDialogProps {
	readonly label: string;
	readonly displayName: string | null;
	readonly listed: Unsynced;
	readonly targets: readonly ConnectedSource[];
	readonly failing: boolean;
	readonly stopped: 'offline' | 'blocked' | null;
	readonly busy: boolean;
	readonly others: number | undefined;
	readonly onServer: boolean;
	readonly leftAtProvider: ReactNode;
	readonly download: (listed: Unsynced) => Promise<void>;
	readonly onAnswer: (answer: UnsentAnswer) => void;
	readonly onCancel: () => void;
}

const summary = (listed: Unsynced): string =>
	[
		...(listed.drawings.length > 0
			? [t('unsent.counted.drawingsNotSent', { count: listed.drawings.length })]
			: []),
		...(listed.renames.length > 0
			? [t('unsent.counted.renames', { count: listed.renames.length })]
			: []),
		...(listed.deletes.length > 0
			? [t('unsent.counted.deletes', { count: listed.deletes.length })]
			: []),
		...(countedFolders(listed).length > 0
			? [t('unsent.counted.folders', { count: countedFolders(listed).length })]
			: []),
		...(listed.rmdirs.length > 0
			? [t('unsent.counted.folderDeletes', { count: listed.rmdirs.length })]
			: []),
		...(listed.files.length > 0
			? [t('unsent.counted.filesNotYetUploaded', { count: listed.files.length })]
			: []),
	].join(' · ');

const why = (stopped: 'offline' | 'blocked'): string =>
	stopped === 'offline' ? t('unsent.disconnect.offline') : t('unsent.disconnect.blocked');

const headline = (listed: Unsynced, label: string): string => {
	if (listed.unverified) return t('unsent.disconnect.unverified', { provider: label });
	return t('unsent.disconnect.headline', { count: countOf(listed), provider: label });
};

const elsewhere = (others: number | undefined): string => {
	if (others === undefined) return t('unsent.disconnect.others.unknown');
	if (others === 0) return t('unsent.disconnect.others.none');
	return others === 1
		? t('unsent.disconnect.others.single')
		: t('unsent.disconnect.others.several', { count: others });
};

const discardQuestion = (listed: Unsynced, label: string): string => {
	const count = listed.drawings.length;
	if (count === 0) return t('unsent.discard.unsentOnly');
	if (listed.unverified) {
		return count === 1
			? t('unsent.disconnect.discardDrawingUnverified', { provider: label })
			: t('unsent.disconnect.discardDrawingsUnverified', { count, provider: label });
	}
	return count === 1
		? t('unsent.disconnect.discardDrawing')
		: t('unsent.disconnect.discardDrawings', { count });
};

const Titles = ({ drawings }: Readonly<{ drawings: readonly DrawingRecord[] }>) => {
	const named = drawings.slice(0, NAMED);
	const rest = drawings.slice(NAMED);
	if (named.length === 0) return null;
	return (
		<>
			<ul aria-label={t('unsent.disconnect.drawings')}>
				{named.map((drawing) => (
					<li key={drawingRef(drawing)}>{titleShown(drawing.title)}</li>
				))}
			</ul>
			{rest.length > 0 && (
				<details>
					<summary>{t('unsent.disconnect.more', { count: rest.length })}</summary>
					<ul aria-label={t('unsent.disconnect.rest')}>
						{rest.map((drawing) => (
							<li key={drawingRef(drawing)}>{titleShown(drawing.title)}</li>
						))}
					</ul>
				</details>
			)}
		</>
	);
};

export const DisconnectDialog = ({
	label,
	displayName,
	listed,
	targets,
	failing,
	stopped,
	busy,
	others,
	onServer,
	leftAtProvider,
	download,
	onAnswer,
	onCancel,
}: DisconnectDialogProps) => {
	const [discarding, setDiscarding] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);
	const save = () => {
		setFailed(null);
		void download(listed).catch((error: unknown) => {
			setFailed(downloadProblem(error));
		});
	};
	const failure = failed !== null && (
		<p className="muted" role="alert">
			{failed}
		</p>
	);
	const named =
		displayName === null
			? label
			: t('connection.sourceName', { provider: label, account: displayName });
	const after = onServer ? (
		<>
			<p className="muted">{elsewhere(others)}</p>
			{(others === undefined || others === 0) && leftAtProvider}
		</>
	) : null;
	const asked = (step: string, question: string, children: ReactNode) => (
		<Question
			key={step}
			className="account-confirm"
			label={question}
			onClose={onCancel}
			busy={busy}
		>
			{children}
		</Question>
	);

	if (isEmpty(listed)) {
		return asked(
			'plain',
			t('unsent.disconnect.group'),
			<>
				<p className="muted">
					{t('unsent.disconnect.plain', { name: named, provider: label })}
				</p>
				{after}
				<QuestionActions
					primary={
						<button
							type="button"
							className="danger"
							disabled={busy}
							onClick={() => {
								onAnswer('discard');
							}}
						>
							{t('unsent.disconnect.confirm')}
						</button>
					}
				/>
			</>
		);
	}

	if (discarding) {
		return asked(
			'discard',
			t('unsent.discard.forGood'),
			<>
				<p>{discardQuestion(listed, label)}</p>
				<Titles drawings={listed.drawings} />
				{failure}
				<QuestionActions
					primary={
						<button
							type="button"
							className="danger"
							disabled={busy}
							onClick={() => {
								onAnswer('discard');
							}}
						>
							{t('unsent.discard.forGood')}
						</button>
					}
				>
					<button
						type="button"
						disabled={busy || !hasUnsentDownload(listed)}
						onClick={save}
					>
						{t('unsent.discard.downloadFirst')}
					</button>
				</QuestionActions>
			</>
		);
	}

	const leaves = canMove(listed, targets) ? leftBehind(listed, label) : null;
	return asked(
		'unsent',
		t('unsent.disconnect.group'),
		<>
			<p className="muted">
				{headline(listed, label)}
				{stopped !== null && ` ${why(stopped)}`}
			</p>
			<p className="muted">{summary(listed)}</p>
			<Titles drawings={listed.drawings} />
			{leaves !== null && (
				<p className="muted">
					{t('unsent.disconnect.movingLeaves', { leftBehind: leaves })}
				</p>
			)}
			{failing && (
				<p className="muted" role="alert">
					{t('unsent.cannotList')}
				</p>
			)}
			{after}
			<MoveUnsent
				listed={listed}
				from={label}
				targets={targets}
				busy={busy}
				disabled={failing}
				onMove={(moveTo) => {
					onAnswer({ moveTo });
				}}
			/>
			{failure}
			<QuestionActions>
				<button type="button" disabled={busy || !hasUnsentDownload(listed)} onClick={save}>
					{t('unsent.disconnect.downloadThem')}
				</button>
				<button
					type="button"
					disabled={busy || failing}
					onClick={() => {
						setDiscarding(true);
					}}
				>
					{t('unsent.disconnect.discardThem')}
				</button>
			</QuestionActions>
		</>
	);
};
