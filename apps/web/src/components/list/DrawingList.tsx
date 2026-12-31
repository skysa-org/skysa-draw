import { parentPath, ROOT } from '@skysa/draw-core';
import { type SyntheticEvent, useEffect, useMemo, useRef, useState } from 'react';

import { download, fileName } from '../../drawing/export/download.js';
import { t } from '../../i18n/t.js';
import { useDb } from '../../store/database.js';
import type { DrawingRecord } from '../../store/db.js';
import {
	createDrawing,
	deleteDrawing,
	duplicateDrawing,
	moveDrawing,
	renameDrawing,
} from '../../store/drawings.js';
import { useDrawings, useFolderTree } from '../../store/hooks.js';
import { flattenTree } from '../../store/tree.js';
import { CloseIcon, MoreIcon } from '../ui/icons.js';
import { Menu, type MenuItem } from '../ui/Menu.js';
import { useDelayedLoading } from '../ui/useDelayedLoading.js';

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/**
 * A drawing's SVG shown as an `<img>` through a `blob:` URL so no script in an
 * untrusted SVG can run and the transparency checker grid sits behind it.
 */
const DrawingThumbnail = ({ text }: Readonly<{ text: string }>) => {
	const url = useMemo(
		() => URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' })),
		[text]
	);
	useEffect(
		() => () => {
			URL.revokeObjectURL(url);
		},
		[url]
	);
	return (
		<span className="drawing-thumb" aria-hidden="true">
			<img src={url} alt="" />
		</span>
	);
};

/** Inline rename field for a drawing row: autofocuses, Escape cancels. */
const RenameRowForm = ({
	initial,
	onSave,
	onCancel,
}: Readonly<{
	initial: string;
	onSave: (title: string) => void;
	onCancel: () => void;
}>) => {
	const [draft, setDraft] = useState(initial);
	const inputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		inputRef.current?.focus();
		inputRef.current?.select();
	}, []);

	const submit = (event: SyntheticEvent) => {
		event.preventDefault();
		if (draft.trim() === '') return;
		onSave(draft);
	};

	return (
		<form className="inline-form drawing-row-form" onSubmit={submit}>
			<label>
				<span className="visually-hidden">{t('drawings.title')}</span>
				<input
					ref={inputRef}
					value={draft}
					onChange={(event) => setDraft(event.target.value)}
					onKeyDown={(event) => {
						if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
						event.preventDefault();
						event.stopPropagation();
						onCancel();
					}}
				/>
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

const exportSvg = (drawing: DrawingRecord): void => {
	const blob = new Blob([drawing.text], { type: 'image/svg+xml' });
	download(blob, fileName(drawing.title, drawing.title, 'image/svg+xml'));
};

/** The drawings in the open folder, newest change first, with search, thumbnails, and row actions. */
export const DrawingList = ({
	folderPath,
	openId,
	onOpen,
	onDeleted,
}: Readonly<{
	folderPath: string;
	openId: string | undefined;
	onOpen: (id: string) => void;
	onDeleted?: (id: string) => void;
}>) => {
	const db = useDb();
	const drawings = useDrawings(folderPath);
	const tree = useFolderTree();
	const [query, setQuery] = useState('');
	const [renamingId, setRenamingId] = useState<string | undefined>(undefined);
	const [deletingId, setDeletingId] = useState<string | undefined>(undefined);
	const showLoading = useDelayedLoading(drawings === undefined);

	const makeNew = () => {
		void createDrawing(db, { title: t('drawings.untitled'), folderPath }).then((made) =>
			onOpen(made.id)
		);
	};

	const flatFolders = flattenTree(tree ?? []);
	const trimmedQuery = query.trim();
	const lowered = trimmedQuery.toLowerCase();
	const visible = (drawings ?? []).filter(
		(drawing) => lowered === '' || drawing.title.toLowerCase().includes(lowered)
	);

	const menuItemsFor = (drawing: DrawingRecord): readonly MenuItem[] => {
		const currentFolder = parentPath(drawing.path);
		const destinations: MenuItem[] = [
			...(currentFolder === ROOT
				? []
				: [
						{
							id: 'move-root',
							label: t('folders.all'),
							onSelect: () => {
								void moveDrawing(db, drawing.id, ROOT);
							},
						},
					]),
			...flatFolders
				.filter(({ node }) => node.path !== currentFolder)
				.map(({ node }) => ({
					id: `move-${node.path}`,
					label: node.path,
					onSelect: () => {
						void moveDrawing(db, drawing.id, node.path);
					},
				})),
		];

		return [
			{
				id: 'rename',
				label: t('drawings.rename'),
				onSelect: () => {
					setDeletingId(undefined);
					setRenamingId(drawing.id);
				},
			},
			{
				id: 'duplicate',
				label: t('drawings.duplicate'),
				onSelect: () => {
					void duplicateDrawing(db, drawing.id, {
						title: t('drawings.copyTitle', { title: drawing.title }),
					});
				},
			},
			{
				id: 'move',
				label: t('drawings.moveTo'),
				disabled: destinations.length === 0,
				onSelect: () => undefined,
				submenu: destinations,
			},
			{
				id: 'export',
				label: t('drawings.export'),
				onSelect: () => exportSvg(drawing),
			},
			{
				id: 'delete',
				label: t('drawings.delete'),
				danger: true,
				separatorBefore: true,
				onSelect: () => {
					setRenamingId(undefined);
					setDeletingId(drawing.id);
				},
			},
		];
	};

	return (
		<section className="drawing-list" aria-label={t('shell.panes.drawings')}>
			<div className="pane-bar">
				<button type="button" className="primary" onClick={makeNew}>
					{t('drawings.new')}
				</button>
			</div>
			<div className="drawing-search">
				<label className="drawing-search-field">
					<span className="visually-hidden">{t('drawings.searchLabel')}</span>
					<input
						type="search"
						value={query}
						placeholder={t('drawings.searchPlaceholder')}
						onChange={(event) => setQuery(event.target.value)}
					/>
				</label>
				{query !== '' && (
					<button
						type="button"
						className="ghost drawing-search-clear"
						aria-label={t('drawings.clearSearch')}
						onClick={() => setQuery('')}
					>
						<CloseIcon size={16} />
					</button>
				)}
			</div>
			{showLoading && (
				<p className="pane-loading" role="status">
					{t('drawings.loading')}
				</p>
			)}
			{drawings !== undefined && drawings.length === 0 && (
				<div className="pane-empty-state">
					<p className="pane-empty">{t('drawings.none')}</p>
					<button type="button" className="primary" onClick={makeNew}>
						{t('drawings.new')}
					</button>
				</div>
			)}
			{drawings !== undefined && drawings.length > 0 && visible.length === 0 && (
				<p className="pane-empty">{t('drawings.noMatches', { query: trimmedQuery })}</p>
			)}
			<ul>
				{visible.map((drawing) => (
					<li key={drawing.id} className="drawing-item">
						{renamingId === drawing.id ? (
							<RenameRowForm
								initial={drawing.title}
								onSave={(next) => {
									void renameDrawing(db, drawing.id, next).then(() =>
										setRenamingId(undefined)
									);
								}}
								onCancel={() => setRenamingId(undefined)}
							/>
						) : deletingId === drawing.id ? (
							<div
								className="inline-form drawing-row-confirm"
								role="alertdialog"
								aria-label={t('drawings.delete')}
							>
								<span>{t('drawings.confirmDelete', { title: drawing.title })}</span>
								<div className="inline-actions">
									<button
										type="button"
										className="primary"
										onClick={() => {
											void deleteDrawing(db, drawing.id).then(() => {
												setDeletingId(undefined);
												onDeleted?.(drawing.id);
											});
										}}
									>
										{t('drawings.delete')}
									</button>
									<button
										type="button"
										className="ghost"
										onClick={() => setDeletingId(undefined)}
									>
										{t('common.cancel')}
									</button>
								</div>
							</div>
						) : (
							<div className="drawing-row-wrap">
								<button
									type="button"
									className="drawing-row"
									aria-current={drawing.id === openId ? 'true' : undefined}
									onClick={() => onOpen(drawing.id)}
								>
									<DrawingThumbnail text={drawing.text} />
									<span className="drawing-row-body">
										<span className="drawing-row-title">{drawing.title}</span>
										<span className="drawing-row-when">
											{t('drawings.changed', {
												when: when.format(drawing.updatedAt),
											})}
										</span>
									</span>
								</button>
								<Menu
									label={t('drawings.more', { title: drawing.title })}
									icon={<MoreIcon size={18} />}
									items={menuItemsFor(drawing)}
									align="end"
								/>
							</div>
						)}
					</li>
				))}
			</ul>
		</section>
	);
};
