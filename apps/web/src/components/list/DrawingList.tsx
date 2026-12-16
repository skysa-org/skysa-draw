import { ROOT } from '@skysa/storage';
import { useMemo, useRef, useState } from 'react';

import { t } from '../../i18n/t.js';
import { importDrawing, type ImportOutcome } from '../../import/importDrawing.js';
import { IMPORT_ACCEPT, IMPORT_FORMATS } from '../../import/registry.js';
import { useDb } from '../../store/database.js';
import { type DrawDatabase, type DrawingRecord, LOCAL_CONNECTION_ID } from '../../store/db.js';
import { createDrawing } from '../../store/drawings.js';
import { useDrawings, useFolderTree, useLibraryPrefs } from '../../store/hooks.js';
import { keeping } from '../../store/keeping.js';
import { groupedUnder } from '../../store/tree.js';
import { DRAWING_TYPE } from '../sidebar/FolderTree.js';
import { Thumbnail } from './Thumbnail.js';

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const formatNames = new Intl.ListFormat(undefined, { type: 'disjunction' });

/** What the user is told of a file imported, a sentence each: nothing where it came through whole. */
const saidOf = (outcome: ImportOutcome, name: string): readonly string[] => {
	if ('made' in outcome) {
		return [outcome, ...outcome.more].flatMap(({ made, lost }) =>
			lost.map((each) => t(`importing.lost.${each}`, { title: made.title }))
		);
	}
	const known = IMPORT_FORMATS.find((each) => each.id === outcome.format);
	const format = known === undefined ? '' : t(known.label);
	switch (outcome.refused) {
		case 'unknown-format':
			return [
				t('importing.unknownFormat', {
					name,
					formats: formatNames.format(IMPORT_FORMATS.map((each) => t(each.label))),
				}),
			];
		case 'too-large':
			return [t('importing.refused.tooLarge', { name })];
		case 'unsupported-version':
			return [t('importing.refused.unsupportedVersion', { name, format })];
		case 'unreadable':
			return [t('importing.refused.unreadable', { name, format })];
	}
};

/** A drawing made in the device's own library exists nowhere else: the browser is asked to keep it (`store/keeping.ts`). */
const keepIfLocal = (db: DrawDatabase, made: DrawingRecord): void => {
	if (made.connectionId === LOCAL_CONNECTION_ID) void keeping.ask(db, 'first-drawing');
};

/** A group's heading: its folder's path from the open folder, as skysa-notes' list has it (`Projects/Q3` under `Work`). */
const pathFrom = (folder: string, path: string): string =>
	folder === ROOT ? path : path.slice(folder.length + 1);

const DrawingRow = ({
	drawing,
	open,
	pinned,
	onOpen,
}: Readonly<{
	drawing: DrawingRecord;
	open: boolean;
	pinned: boolean;
	onOpen: (id: string) => void;
}>) => (
	<li>
		<button
			type="button"
			className="drawing-row"
			data-pinned={pinned || undefined}
			aria-current={open ? 'true' : undefined}
			draggable
			onDragStart={(event) => {
				// Onto a folder in the sidebar, which moves it there; the menu's
				// Move to folder… in the editor does the same without a drag.
				event.dataTransfer.setData(DRAWING_TYPE, drawing.id);
				event.dataTransfer.effectAllowed = 'move';
			}}
			onClick={() => onOpen(drawing.id)}
		>
			<Thumbnail text={drawing.text} hash={drawing.contentHash} />
			<span className="drawing-row-title">{drawing.title}</span>
			{pinned && <span className="visually-hidden">{t('drawings.pinned')}</span>}
			<span className="drawing-row-when">
				{t('drawings.changed', { when: when.format(drawing.updatedAt) })}
			</span>
		</button>
	</li>
);

/**
 * The drawings under the open folder and the ways to make one: new, or
 * imported from a file. The folder's own drawings first, then those of each
 * folder inside it, at any depth, together under its path, in the sidebar's
 * order (`groupedUnder`); "All drawings" is every drawing in the source, the
 * ones in no folder first. Newest made first in each group
 * (docs/decisions/0007-folders.md).
 */
export const DrawingList = ({
	folderPath,
	openId,
	onOpen,
}: {
	folderPath: string;
	openId: string | undefined;
	onOpen: (id: string) => void;
}) => {
	const db = useDb();
	const drawings = useDrawings(folderPath);
	const tree = useFolderTree();
	const pinned = useLibraryPrefs()?.pins.drawings;
	const isPinned = (drawing: DrawingRecord) => pinned?.has(drawing.id) === true;
	// Grouped again only when what it is grouped from changes, not at every
	// draw of the list: a busy or a notice is no reason to walk every drawing.
	const groups = useMemo(
		() =>
			groupedUnder(
				drawings ?? [],
				folderPath,
				tree,
				(drawing) => pinned?.has(drawing.id) === true
			),
		[drawings, folderPath, tree, pinned]
	);
	const picker = useRef<HTMLInputElement>(null);
	const [busy, setBusy] = useState(false);
	const [notices, setNotices] = useState<readonly string[]>([]);

	/** The files imported one after another, into the open folder; the last made opens, the first artboard of a file of several. */
	const importFiles = async (files: readonly File[]): Promise<void> => {
		if (files.length === 0 || busy) return;
		setBusy(true);
		setNotices([]);
		const outcomes = await files.reduce<Promise<readonly ImportOutcome[]>>(
			async (sofar, file) => [
				...(await sofar),
				await importDrawing(db, file, { folderPath }),
			],
			Promise.resolve([])
		);
		setBusy(false);
		const made = outcomes.flatMap((outcome) => ('made' in outcome ? [outcome.made] : []));
		outcomes
			.flatMap((outcome) =>
				'made' in outcome ? [outcome.made, ...outcome.more.map((each) => each.made)] : []
			)
			.forEach((each) => keepIfLocal(db, each));
		setNotices(outcomes.flatMap((outcome, at) => saidOf(outcome, files[at]?.name ?? '')));
		const last = made.at(-1);
		if (last !== undefined) onOpen(last.id);
	};

	return (
		<section
			className="drawing-list"
			aria-label={t('shell.panes.drawings')}
			aria-busy={busy}
			onDragOver={(event) => {
				if (event.dataTransfer.types.includes('Files')) event.preventDefault();
			}}
			onDrop={(event) => {
				if (event.dataTransfer.files.length === 0) return;
				// Taken from the browser even while busy, which would open the file
				// in place of the app; dropped then, as the button is disabled.
				event.preventDefault();
				void importFiles([...event.dataTransfer.files]);
			}}
		>
			<div className="pane-bar">
				<button
					type="button"
					className="primary"
					onClick={() => {
						void createDrawing(db, { title: t('drawings.untitled'), folderPath }).then(
							(made) => {
								// The moment the browser can be asked to keep it, prompt and
								// all, once per device.
								keepIfLocal(db, made);
								onOpen(made.id);
							}
						);
					}}
				>
					{t('drawings.new')}
				</button>
				<button type="button" disabled={busy} onClick={() => picker.current?.click()}>
					{busy ? t('importing.busy') : t('importing.import')}
				</button>
				<input
					ref={picker}
					type="file"
					hidden
					multiple
					accept={IMPORT_ACCEPT}
					onChange={(event) => {
						const files = [...(event.currentTarget.files ?? [])];
						// Cleared, so that the same file chosen again is a change again.
						event.currentTarget.value = '';
						void importFiles(files);
					}}
				/>
			</div>
			{notices.length > 0 && (
				<div className="pane-notice" role="status">
					{notices.map((said, at) => (
						<p key={at}>{said}</p>
					))}
				</div>
			)}
			{drawings !== undefined && drawings.length === 0 && (
				<p className="pane-empty">{t('drawings.none')}</p>
			)}
			{groups.map((group) =>
				group.path === folderPath ? (
					<ul key={group.path}>
						{group.items.map((drawing) => (
							<DrawingRow
								key={drawing.id}
								drawing={drawing}
								open={drawing.id === openId}
								pinned={isPinned(drawing)}
								onOpen={onOpen}
							/>
						))}
					</ul>
				) : (
					<section
						key={group.path}
						className="drawing-group"
						aria-label={pathFrom(folderPath, group.path)}
					>
						<h3 className="drawing-group-path">{pathFrom(folderPath, group.path)}</h3>
						<ul>
							{group.items.map((drawing) => (
								<DrawingRow
									key={drawing.id}
									drawing={drawing}
									open={drawing.id === openId}
									pinned={isPinned(drawing)}
									onOpen={onOpen}
								/>
							))}
						</ul>
					</section>
				)
			)}
		</section>
	);
};
