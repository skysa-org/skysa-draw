import { setTimer } from '@skysa/client';
import { isWithin, ROOT } from '@skysa/storage';
import {
	type KeyboardEvent,
	type SyntheticEvent,
	useCallback,
	useMemo,
	useRef,
	useState,
} from 'react';
import { flushSync } from 'react-dom';

import { useFocusOnMount } from '../../hooks/useFocusOnMount.js';
import { t } from '../../i18n/t.js';
import { importDrawing, type ImportOutcome } from '../../import/importDrawing.js';
import { IMPORT_ACCEPT, IMPORT_FORMATS } from '../../import/registry.js';
import { useDb } from '../../store/database.js';
import { type DrawDatabase, type DrawingRecord, LOCAL_CONNECTION_ID } from '../../store/db.js';
import { createDrawing, deleteDrawing, renameDrawing } from '../../store/drawings.js';
import { useDrawings, useFolderTree, useLibraryPrefs } from '../../store/hooks.js';
import { keeping } from '../../store/keeping.js';
import { titleShown } from '../../store/titles.js';
import { groupedUnder } from '../../store/tree.js';
import { DRAWING_TYPE } from '../sidebar/FolderTree.js';
import { MoveDrawingDialog } from '../sidebar/MoveDialog.js';
import { ContextMenu, type MenuPoint } from '../ui/ContextMenu.js';
import { MoreIcon } from '../ui/icons.js';
import { Menu, type MenuItem } from '../ui/Menu.js';
import { useBothRefs } from '../ui/MenuList.js';
import { useNotices } from '../ui/notices.js';
import { useFloatingPlacement } from '../ui/placement.js';
import { useNameField } from '../ui/useNameField.js';
import { useOpenDrawing } from './openDrawing.js';
import { Thumbnail } from './Thumbnail.js';

/** How long to wait before showing the subtle loading indicator for the drawing list. */
export const LOADING_DELAY_MS = 150;

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const formatNames = new Intl.ListFormat(undefined, { type: 'disjunction' });

type Asking =
	| Readonly<{ kind: 'rename'; id: string }>
	| Readonly<{ kind: 'delete'; id: string }>
	| Readonly<{ kind: 'move'; drawing: DrawingRecord }>;

type RowContext = Readonly<{ drawing: DrawingRecord; at: MenuPoint }>;

type FocusWanted = Readonly<{ id: string; path: string }> | 'first' | 'new';

const IMPORT_NOTICE = 'import';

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

const keepIfLocal = (db: DrawDatabase, made: DrawingRecord): void => {
	if (made.connectionId === LOCAL_CONNECTION_ID) void keeping.ask(db, 'first-drawing');
};

const pathFrom = (folder: string, path: string): string =>
	folder === ROOT ? path : path.slice(folder.length + 1);

const rowsIn = (section: HTMLElement | null): HTMLElement[] => [
	...(section?.querySelectorAll<HTMLElement>('.drawing-row') ?? []),
];

const RenameDrawingForm = ({
	initial,
	onSubmit,
	onCancel,
}: Readonly<{
	initial: string;
	onSubmit: (name: string) => void;
	onCancel: () => void;
}>) => {
	const { element, value, onChange, onKeyDown } = useNameField({ initial, onCancel });
	const submit = (event: SyntheticEvent) => {
		event.preventDefault();
		onSubmit(value);
	};
	return (
		<form className="inline-form folder-form" onSubmit={submit}>
			<label>
				<span className="visually-hidden">{t('drawings.title')}</span>
				<input ref={element} value={value} onChange={onChange} onKeyDown={onKeyDown} />
			</label>
			<div className="inline-actions">
				<button type="submit" className="primary">
					{t('drawings.save')}
				</button>
				<button type="button" className="ghost" onClick={onCancel}>
					{t('common.cancel')}
				</button>
			</div>
		</form>
	);
};

const DeleteDrawingQuestion = ({
	title,
	onDelete,
	onCancel,
}: Readonly<{ title: string; onDelete: () => void; onCancel: () => void }>) => {
	const confirm = useRef<HTMLButtonElement>(null);
	useFocusOnMount(confirm);
	const cancelOnEscape = (event: KeyboardEvent) => {
		if (event.key !== 'Escape') return;
		event.preventDefault();
		onCancel();
	};
	return (
		<div
			className="inline-form folder-form"
			role="alertdialog"
			aria-label={t('drawings.delete')}
		>
			<span>{t('drawings.confirmDelete', { title })}</span>
			<div className="inline-actions">
				<button
					ref={confirm}
					type="button"
					className="primary"
					onClick={onDelete}
					onKeyDown={cancelOnEscape}
				>
					{t('drawings.delete')}
				</button>
				<button
					type="button"
					className="ghost"
					onClick={onCancel}
					onKeyDown={cancelOnEscape}
				>
					{t('common.cancel')}
				</button>
			</div>
		</div>
	);
};

const DrawingRow = ({
	drawing,
	open,
	pinned,
	asking,
	items,
	onOpen,
	onContextMenu,
	onRename,
	onDelete,
	onCancel,
}: Readonly<{
	drawing: DrawingRecord;
	open: boolean;
	pinned: boolean;
	asking: Asking | undefined;
	items: readonly MenuItem[];
	onOpen: (id: string) => void;
	onContextMenu: (drawing: DrawingRecord, at: MenuPoint) => void;
	onRename: (drawing: DrawingRecord, name: string) => void;
	onDelete: (drawing: DrawingRecord) => void;
	onCancel: (id: string) => void;
}>) => {
	const displayTitle = titleShown(drawing.title);
	const here = asking !== undefined && 'id' in asking && asking.id === drawing.id;
	if (here && asking.kind === 'rename') {
		return (
			<li>
				<RenameDrawingForm
					initial={drawing.title}
					onSubmit={(name) => onRename(drawing, name)}
					onCancel={() => onCancel(drawing.id)}
				/>
			</li>
		);
	}
	if (here && asking.kind === 'delete') {
		return (
			<li>
				<DeleteDrawingQuestion
					title={displayTitle}
					onDelete={() => onDelete(drawing)}
					onCancel={() => onCancel(drawing.id)}
				/>
			</li>
		);
	}
	return (
		<li>
			<div
				className="drawing-item"
				onContextMenu={(event) => {
					event.preventDefault();
					onContextMenu(drawing, { x: event.clientX, y: event.clientY });
				}}
			>
				<button
					type="button"
					className="drawing-row"
					data-id={drawing.id}
					data-path={drawing.path}
					data-pinned={pinned || undefined}
					aria-current={open ? 'true' : undefined}
					draggable
					onDragStart={(event) => {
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
				<Menu
					label={t('drawings.more', { title: displayTitle })}
					icon={<MoreIcon />}
					items={items}
					align="end"
				/>
			</div>
		</li>
	);
};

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
	onDeleted,
	takeFocus = false,
	onFocusTaken,
	onLeftOpen,
}: {
	folderPath: string;
	openId: string | undefined;
	onOpen: (id: string) => void;
	onDeleted?: ((drawing: DrawingRecord) => void) | undefined;
	takeFocus?: boolean | undefined;
	onFocusTaken?: (() => void) | undefined;
	onLeftOpen?: (() => void) | undefined;
}) => {
	const db = useDb();
	const open = useOpenDrawing();
	const notices = useNotices();
	const placement = useFloatingPlacement();
	const drawings = useDrawings(folderPath);
	const tree = useFolderTree();
	const pinned = useLibraryPrefs()?.pins.drawings;
	const isPinned = (drawing: DrawingRecord) => pinned?.has(drawing.id) === true;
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
	const section = useRef<HTMLElement>(null);
	const picker = useRef<HTMLInputElement>(null);
	const [busy, setBusy] = useState(false);
	const [asking, setAsking] = useState<Asking | undefined>(undefined);
	const [contextMenu, setContextMenu] = useState<RowContext | undefined>(undefined);
	const [focusWanted, setFocusWanted] = useState<FocusWanted | undefined>(undefined);
	const newButton = useRef<HTMLButtonElement>(null);

	const loading = drawings === undefined;
	const [showLoading, setShowLoading] = useState(false);
	if (!loading && showLoading) setShowLoading(false);
	const wanted: FocusWanted | undefined = takeFocus ? 'first' : focusWanted;
	const listed = useCallback(
		(node: HTMLElement | null) => {
			if (node === null) return undefined;
			if (loading) return setTimer(() => setShowLoading(true), LOADING_DELAY_MS);
			if (wanted === undefined) return undefined;
			const rows = rowsIn(node);
			const target =
				wanted === 'new'
					? newButton.current
					: wanted === 'first'
						? (rows[0] ?? newButton.current)
						: rows.find(
								(row) =>
									row.dataset.id === wanted.id && row.dataset.path === wanted.path
							);
			if (target === undefined) return undefined;
			target?.focus();
			setFocusWanted(undefined);
			if (takeFocus) onFocusTaken?.();
			return undefined;
		},
		[loading, wanted, takeFocus, onFocusTaken, drawings]
	);
	const listRef = useBothRefs(section, listed);

	const done = () => setAsking(undefined);

	const focusRow = (id: string) => {
		rowsIn(section.current)
			.find((row) => row.dataset.id === id)
			?.focus();
	};

	const cancel = (id: string) => {
		flushSync(done);
		focusRow(id);
	};

	const rename = (drawing: DrawingRecord, name: string) => {
		void renameDrawing(db, drawing.id, name, { connectionId: drawing.connectionId }).then(
			() => {
				flushSync(done);
				focusRow(drawing.id);
			},
			() => {
				flushSync(done);
				focusRow(drawing.id);
				notices.say({ message: t('drawings.renameFailed'), tone: 'error' });
			}
		);
	};

	const whenGone = (drawing: DrawingRecord): FocusWanted => {
		const shown = groups.flatMap((group) => group.items);
		const at = shown.findIndex((each) => each.id === drawing.id);
		const neighbor = shown[at + 1] ?? shown[at - 1];
		return neighbor === undefined ? 'new' : { id: neighbor.id, path: neighbor.path };
	};

	const deleteFailed = (drawing: DrawingRecord) => {
		flushSync(done);
		focusRow(drawing.id);
		notices.say({ message: t('drawings.deleteFailed'), tone: 'error' });
	};

	const remove = (drawing: DrawingRecord) => {
		if (open?.id === drawing.id) {
			flushSync(done);
			focusRow(drawing.id);
			void open.remove().then(onLeftOpen, () => deleteFailed(drawing));
			return;
		}
		const next = whenGone(drawing);
		void deleteDrawing(db, drawing.id, { connectionId: drawing.connectionId }).then(
			() => {
				flushSync(done);
				setFocusWanted(next);
				onDeleted?.(drawing);
			},
			() => deleteFailed(drawing)
		);
	};

	const movedFrom = (drawing: DrawingRecord) => {
		const next = whenGone(drawing);
		return (after: DrawingRecord) => {
			setFocusWanted(
				isWithin(after.path, folderPath) ? { id: after.id, path: after.path } : next
			);
		};
	};

	const menuOf = (drawing: DrawingRecord): readonly MenuItem[] => [
		{
			id: 'rename',
			label: t('drawings.rename'),
			onSelect: () => setAsking({ kind: 'rename', id: drawing.id }),
		},
		{
			id: 'move',
			label: t('drawings.move'),
			onSelect: () => setAsking({ kind: 'move', drawing }),
		},
		{
			id: 'delete',
			label: t('drawings.delete'),
			danger: true,
			separatorBefore: true,
			onSelect: () => setAsking({ kind: 'delete', id: drawing.id }),
		},
	];

	const importFiles = async (files: readonly File[]): Promise<void> => {
		if (files.length === 0 || busy) return;
		setBusy(true);
		notices.unkeepAbout(IMPORT_NOTICE);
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
		const said = outcomes.flatMap((outcome, at) => saidOf(outcome, files[at]?.name ?? ''));
		if (said.length > 0) {
			const hasError = outcomes.some((outcome) => 'refused' in outcome);
			notices.keep({
				message: said.join(' '),
				tone: hasError ? 'error' : 'warning',
				about: IMPORT_NOTICE,
			});
		}
		const last = made.at(-1);
		if (last !== undefined) onOpen(last.id);
	};

	const renderRow = (drawing: DrawingRecord) => (
		<DrawingRow
			key={drawing.id}
			drawing={drawing}
			open={drawing.id === openId}
			pinned={isPinned(drawing)}
			asking={asking}
			items={menuOf(drawing)}
			onOpen={onOpen}
			onContextMenu={(target, at) => setContextMenu({ drawing: target, at })}
			onRename={rename}
			onDelete={remove}
			onCancel={cancel}
		/>
	);

	return (
		<section
			ref={listRef}
			className="drawing-list"
			aria-label={t('shell.panes.drawings')}
			aria-busy={busy || loading}
			onDragOver={(event) => {
				if (event.dataTransfer.types.includes('Files')) event.preventDefault();
			}}
			onDrop={(event) => {
				if (event.dataTransfer.files.length === 0) return;
				event.preventDefault();
				void importFiles([...event.dataTransfer.files]);
			}}
		>
			<div className="pane-bar">
				<button
					ref={newButton}
					type="button"
					className="primary"
					onClick={() => {
						void createDrawing(db, { title: t('drawings.untitled'), folderPath }).then(
							(made) => {
								keepIfLocal(db, made);
								onOpen(made.id);
							},
							() => {
								notices.say({
									message: t('drawings.createFailed'),
									tone: 'error',
								});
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
						event.currentTarget.value = '';
						void importFiles(files);
					}}
				/>
			</div>
			{loading && showLoading && (
				<p className="pane-loading" role="status">
					{t('drawings.loading')}
				</p>
			)}
			{drawings !== undefined && drawings.length === 0 && (
				<p className="pane-empty">{t('drawings.none')}</p>
			)}
			{groups.map((group) =>
				group.path === folderPath ? (
					<ul key={group.path}>{group.items.map(renderRow)}</ul>
				) : (
					<section
						key={group.path}
						className="drawing-group"
						aria-label={pathFrom(folderPath, group.path)}
					>
						<h3 className="drawing-group-path">{pathFrom(folderPath, group.path)}</h3>
						<ul>{group.items.map(renderRow)}</ul>
					</section>
				)
			)}
			<ContextMenu
				label={
					contextMenu === undefined
						? ''
						: t('drawings.more', { title: titleShown(contextMenu.drawing.title) })
				}
				items={contextMenu === undefined ? [] : menuOf(contextMenu.drawing)}
				at={contextMenu?.at}
				onClose={() => setContextMenu(undefined)}
			/>
			{asking?.kind === 'move' && (
				<MoveDrawingDialog
					row={asking.drawing}
					placement={placement}
					onMoved={movedFrom(asking.drawing)}
					onFailed={() => notices.say({ message: t('folders.failed'), tone: 'error' })}
					onClose={done}
				/>
			)}
		</section>
	);
};
