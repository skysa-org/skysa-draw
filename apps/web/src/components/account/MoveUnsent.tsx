import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { t } from '../../i18n/t.js';
import type { ConnectedSource } from '../../store/connection.js';
import { LOCAL_CONNECTION_ID } from '../../store/db.js';
import { isLiveSource } from '../../store/rowStates.js';
import { countedFolders, movable, type Unsynced } from '../../store/unsynced.js';
import { connectedName, sourceName } from '../../sync/account.js';
import { Question, QuestionActions } from './Question.js';

interface MoveUnsentProps {
	readonly listed: Unsynced;
	readonly from: string;
	readonly targets: readonly ConnectedSource[];
	readonly busy: boolean;
	readonly disabled: boolean;
	readonly onMove: (target: string, shown: Unsynced) => void;
}

/**
 * Where one source's unsent work could go: every *other* source that is
 * connected. Not a detached one, which cannot send what it is handed either,
 * and not the device's own pile, which nothing shows while a source is
 * connected — a drawing put there would be one the user cannot find.
 */
export const otherLiveSources = (
	sources: readonly ConnectedSource[] | undefined,
	connectionId: string
): ConnectedSource[] =>
	(sources ?? []).filter(
		(source) =>
			source.connectionId !== connectionId &&
			source.connectionId !== LOCAL_CONNECTION_ID &&
			isLiveSource(source)
	);

/**
 * Whether moving is a thing to offer at all.
 *
 * Nowhere to put it; nothing of the kind a move takes, where all that is unsent
 * is a rename or a delete that belongs to the account being left — "Move 0
 * drawings" would be a discard reached through a button that says Move; or a
 * source whose files nobody has checked against its remote yet, where
 * everything it holds is listed and a move would copy a whole synced library
 * into another account on a count known to be wrong (`Unsynced.unverified`).
 * `moveUnsyncedTo` refuses each of these too: this is what keeps the user from
 * being offered it in the first place.
 */
export const canMove = (listed: Unsynced, targets: readonly ConnectedSource[]): boolean =>
	targets.length > 0 && !listed.unverified && movable(listed) > 0;

const targetName = (source: ConnectedSource): string => sourceName(source) ?? connectedName(source);

/**
 * What is *not* moved, and where it stays. An unsent rename and an unsent
 * delete are each about a file that only the account being left has: the rename
 * leaves it under its old name, in full, and the delete can never be sent at
 * all once the account is disconnected. Neither means anything in another
 * account, so neither is carried — and a user who is not told that will find
 * the file still there and think something went wrong.
 */
export const leftBehind = (listed: Unsynced, from: string): string | null => {
	const [deletes, renames] = [listed.deletes.length, listed.renames.length];
	if (deletes > 0 && renames > 0) {
		return t('unsent.move.left.both', {
			deletes: t('unsent.counted.deletes', { count: deletes }),
			count: renames,
			source: from,
		});
	}
	if (deletes > 0) return t('unsent.move.left.deletes', { count: deletes, source: from });
	if (renames > 0) return t('unsent.move.left.renames', { count: renames, source: from });
	return null;
};

const going = (listed: Unsynced, step: 'offer' | 'going', target: string): string => {
	const drawings = listed.drawings.length;
	const folders = countedFolders(listed).length;
	const files = listed.portable.length;
	const saidDrawings = () => t('unsent.counted.drawings', { count: drawings });
	const saidFolders = () => t('unsent.counted.folders', { count: folders });
	if (drawings === 0 && folders + files > 0) {
		if (folders === 0) return t(`unsent.move.${step}.files`, { count: files, target });
		if (files === 0) return t(`unsent.move.${step}.folders`, { count: folders, target });
		return t(`unsent.move.${step}.foldersFiles`, {
			folders: saidFolders(),
			count: files,
			target,
		});
	}
	if (folders > 0 && files > 0) {
		return t(`unsent.move.${step}.all`, {
			drawings: saidDrawings(),
			folders: saidFolders(),
			count: files,
			target,
		});
	}
	if (folders > 0) {
		return t(`unsent.move.${step}.drawingsFolders`, {
			drawings: saidDrawings(),
			count: folders,
			target,
		});
	}
	if (files > 0) {
		return t(`unsent.move.${step}.drawingsFiles`, {
			drawings: saidDrawings(),
			count: files,
			target,
		});
	}
	return t(`unsent.move.${step}.drawings`, { count: drawings, target });
};

const linkedDrawing = (listed: Unsynced, from: string): string | null =>
	listed.linked.length === 0 && listed.portable.length === listed.files.length
		? null
		: t('unsent.move.linked', { source: from });

const alsoThere = (listed: Unsynced): number =>
	listed.drawings.filter((drawing) => drawing.remoteId !== undefined).length;

export const MoveUnsent = ({ listed, from, targets, busy, disabled, onMove }: MoveUnsentProps) => {
	const [chosen, setChosen] = useState<string | undefined>(targets[0]?.connectionId);
	const [shown, setShown] = useState<Unsynced | null>(null);
	const openButton = useRef<HTMLButtonElement>(null);
	const cancel = () => {
		flushSync(() => {
			setShown(null);
		});
		openButton.current?.focus();
	};

	const target = targets.find((source) => source.connectionId === chosen) ?? targets[0];
	if (target === undefined || !canMove(listed, targets)) return null;
	const into = targetName(target);

	if (shown === null) {
		return (
			<>
				{targets.length > 1 && (
					<fieldset className="account-targets">
						<legend>{t('unsent.move.which')}</legend>
						{targets.map((source) => (
							<label key={source.connectionId}>
								<input
									type="radio"
									name="move-target"
									value={source.connectionId}
									checked={source.connectionId === target.connectionId}
									onChange={() => {
										setChosen(source.connectionId);
									}}
								/>
								{targetName(source)}
							</label>
						))}
					</fieldset>
				)}
				<button
					ref={openButton}
					type="button"
					disabled={busy || disabled}
					onClick={() => {
						setShown(listed);
					}}
				>
					{going(listed, 'offer', into)}
				</button>
			</>
		);
	}

	const older = alsoThere(shown);
	const also = leftBehind(shown, from);
	const linked = linkedDrawing(shown, from);
	return (
		<Question
			className="account-confirm"
			label={t('unsent.move.group')}
			onClose={cancel}
			busy={busy}
		>
			<p>
				{going(shown, 'going', into)}
				{older > 0 && ` ${t('unsent.move.alsoThere', { count: older, source: from })}`}
				{also !== null && ` ${also}`}
				{linked !== null && ` ${linked}`}
			</p>
			<QuestionActions
				primary={
					<button
						type="button"
						className="primary"
						disabled={busy}
						onClick={() => {
							onMove(target.connectionId, shown);
						}}
					>
						{t('unsent.move.confirm')}
					</button>
				}
			/>
		</Question>
	);
};
