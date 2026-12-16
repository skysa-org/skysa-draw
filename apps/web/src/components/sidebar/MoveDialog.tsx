import { parentPath, ROOT } from '@skysa/storage';
import { useState } from 'react';

import { t } from '../../i18n/t.js';
import { useDb } from '../../store/database.js';
import type { DrawingRecord } from '../../store/db.js';
import { moveDrawing } from '../../store/drawings.js';
import { useFolderTree } from '../../store/hooks.js';
import { folderPathsOf } from '../../store/tree.js';
import { DialogForm } from '../ui/DialogForm.js';
import { PanelHost } from '../ui/PanelHost.js';
import type { Floating } from '../ui/placement.js';
import { RadioRows } from '../ui/RadioRows.js';

/**
 * Where a folder or a drawing goes, chosen from a list (docs/decisions/0007-folders.md):
 * the way to move one without dragging it, as WCAG 2.5.7 asks of anything a
 * drag does. The destinations are paths, the top of the source first, in
 * the order the caller gives; the first is chosen to start with. A sheet on
 * compact and a drawer elsewhere, as every dialog of the frame's is.
 */
export const MoveDialog = ({
	placement,
	name,
	destinations,
	onMove,
	onClose,
}: Readonly<{
	placement: Floating;
	/** What is moving: a folder's name or a drawing's title. */
	name: string;
	/** Paths it can go to, `ROOT` for the top of the source. */
	destinations: readonly string[];
	onMove: (to: string) => void;
	onClose: () => void;
}>) => {
	// What the user checked, where it is still a destination; the first one
	// until then. Derived rather than kept: the destinations can arrive after
	// the dialog does, as the folders' query answers, and a choice frozen at
	// the first draw would be none of them.
	const [chosen, setChosen] = useState<string | undefined>(undefined);
	const to = chosen !== undefined && destinations.includes(chosen) ? chosen : destinations[0];
	const title = t('folders.moveTitle', { name });
	return (
		<PanelHost placement={placement} open onClose={onClose} label={title}>
			<DialogForm
				title={title}
				applyLabel={t('folders.moveApply')}
				canApply={to !== undefined}
				onApply={() => {
					if (to !== undefined) onMove(to);
				}}
				onClose={onClose}
			>
				<RadioRows
					legend={t('folders.moveTo')}
					choices={destinations.map((path) => ({
						value: path,
						label: path === ROOT ? t('folders.topLevel') : path,
					}))}
					value={to ?? ''}
					onChange={setChosen}
				/>
			</DialogForm>
		</PanelHost>
	);
};

/**
 * Move to folder…: a dialog of every folder but the one the drawing is in,
 * and the top of the source, as a folder's move offers (`MoveDialog`).
 */
export const MoveDrawingDialog = ({
	row,
	placement,
	onFailed,
	onClose,
}: Readonly<{
	row: DrawingRecord;
	placement: Floating;
	onFailed: () => void;
	onClose: () => void;
}>) => {
	const db = useDb();
	const folders = useFolderTree();
	return (
		<MoveDialog
			placement={placement}
			name={row.title === '' ? t('drawings.untitled') : row.title}
			destinations={[ROOT, ...folderPathsOf(folders ?? [])].filter(
				(path) => path !== parentPath(row.path)
			)}
			onMove={(to) => {
				void moveDrawing(db, row.id, to, { connectionId: row.connectionId }).catch(
					onFailed
				);
			}}
			onClose={onClose}
		/>
	);
};
