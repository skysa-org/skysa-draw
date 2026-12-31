import { isWithin, rebasePath, ROOT } from '@skysa/draw-core';
import { useRouterState } from '@tanstack/react-router';
import { type CSSProperties, type SyntheticEvent, useEffect, useRef, useState } from 'react';

import { t } from '../../i18n/t.js';
import { useDb } from '../../store/database.js';
import { createFolder, deleteFolder, renameFolder } from '../../store/folders.js';
import { useFolderTree } from '../../store/hooks.js';
import { drawingsUnder, type FolderNode } from '../../store/tree.js';
import { AccountPanel, returnPath } from '../account/AccountPanel.js';
import { SourcePanel } from '../sources/SourcePanel.js';
import { IconButton } from '../ui/IconButton.js';
import { ICONS, MoreIcon } from '../ui/icons.js';
import { Menu, type MenuItem } from '../ui/Menu.js';

/** A field that takes the focus as it appears, the way a prompt would; Escape cancels. */
const NameField = ({
	value,
	invalid,
	selectOnFocus = false,
	onChange,
	onCancel,
}: Readonly<{
	value: string;
	invalid: boolean;
	selectOnFocus?: boolean;
	onChange: (value: string) => void;
	onCancel: () => void;
}>) => {
	const ref = useRef<HTMLInputElement>(null);
	useEffect(() => {
		ref.current?.focus();
		if (selectOnFocus) ref.current?.select();
	}, [selectOnFocus]);
	return (
		<label>
			<span className="visually-hidden">{t('folders.name')}</span>
			<input
				ref={ref}
				value={value}
				onChange={(event) => onChange(event.target.value)}
				onKeyDown={(event) => {
					if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
					event.preventDefault();
					event.stopPropagation();
					onCancel();
				}}
				aria-invalid={invalid}
			/>
		</label>
	);
};

interface FolderFormProps {
	readonly value: string;
	readonly refused: string | undefined;
	readonly submitLabel: string;
	readonly selectOnFocus?: boolean;
	readonly onChange: (value: string) => void;
	readonly onSubmit: (event: SyntheticEvent) => void;
	readonly onCancel: () => void;
}

const FolderForm = ({
	value,
	refused,
	submitLabel,
	selectOnFocus = false,
	onChange,
	onSubmit,
	onCancel,
}: FolderFormProps) => (
	<form className="inline-form" onSubmit={onSubmit}>
		<NameField
			value={value}
			invalid={refused !== undefined}
			selectOnFocus={selectOnFocus}
			onChange={onChange}
			onCancel={onCancel}
		/>
		{refused !== undefined && (
			<p className="form-error" role="alert">
				{refused}
			</p>
		)}
		<div className="inline-actions">
			<button type="submit" className="primary">
				{submitLabel}
			</button>
			<button type="button" className="ghost" onClick={onCancel}>
				{t('common.cancel')}
			</button>
		</div>
	</form>
);

type FolderMode =
	| Readonly<{ kind: 'idle' }>
	| Readonly<{ kind: 'create'; parentPath: string }>
	| Readonly<{ kind: 'rename'; path: string }>
	| Readonly<{ kind: 'delete'; node: FolderNode }>;

const IDLE: FolderMode = { kind: 'idle' };

interface BranchProps {
	readonly nodes: readonly FolderNode[];
	readonly depth: number;
	readonly folderPath: string;
	readonly collapsed: ReadonlySet<string>;
	readonly mode: FolderMode;
	readonly draft: string;
	readonly refused: string | undefined;
	readonly onToggle: (path: string) => void;
	readonly onOpen: (path: string) => void;
	readonly onStartCreate: (parentPath: string) => void;
	readonly onStartRename: (node: FolderNode) => void;
	readonly onStartDelete: (node: FolderNode) => void;
	readonly onDraftChange: (value: string) => void;
	readonly onSubmitRename: (path: string) => (event: SyntheticEvent) => void;
	readonly onSubmitCreate: (parentPath: string) => (event: SyntheticEvent) => void;
	readonly onConfirmDelete: (path: string) => void;
	readonly onCancel: () => void;
}

const FolderBranch = ({
	nodes,
	depth,
	folderPath,
	collapsed,
	mode,
	draft,
	refused,
	onToggle,
	onOpen,
	onStartCreate,
	onStartRename,
	onStartDelete,
	onDraftChange,
	onSubmitRename,
	onSubmitCreate,
	onConfirmDelete,
	onCancel,
}: BranchProps) => (
	<>
		{nodes.map((node) => {
			const hasChildren = node.children.length > 0;
			const isCollapsed = collapsed.has(node.path);
			const totalDrawings = drawingsUnder(node);
			const items: readonly MenuItem[] = [
				{
					id: 'new-subfolder',
					label: t('folders.newSubfolder'),
					onSelect: () => onStartCreate(node.path),
				},
				{
					id: 'rename',
					label: t('folders.rename'),
					onSelect: () => onStartRename(node),
				},
				{
					id: 'delete',
					label: t('folders.delete'),
					danger: true,
					separatorBefore: true,
					onSelect: () => onStartDelete(node),
				},
			];
			const indentStyle = { '--folder-depth': depth } as CSSProperties;

			return (
				<li key={node.path} className="folder-item" style={indentStyle}>
					{mode.kind === 'rename' && mode.path === node.path ? (
						<FolderForm
							value={draft}
							refused={refused}
							submitLabel={t('folders.save')}
							selectOnFocus
							onChange={onDraftChange}
							onSubmit={onSubmitRename(node.path)}
							onCancel={onCancel}
						/>
					) : mode.kind === 'delete' && mode.node.path === node.path ? (
						<div
							className="inline-form folder-confirm"
							role="alertdialog"
							aria-label={t('folders.delete')}
						>
							<span>
								{totalDrawings > 0
									? t('folders.confirmDeleteWithDrawings', {
											name: node.name,
											count: totalDrawings,
										})
									: t('folders.confirmDelete', { name: node.name })}
							</span>
							<div className="inline-actions">
								<button
									type="button"
									className="primary"
									onClick={() => onConfirmDelete(node.path)}
								>
									{t('folders.delete')}
								</button>
								<button type="button" className="ghost" onClick={onCancel}>
									{t('common.cancel')}
								</button>
							</div>
						</div>
					) : (
						<div className="folder-row-wrap">
							{hasChildren && (
								<IconButton
									icon={
										isCollapsed ? (
											<ICONS.chevronRight size={16} />
										) : (
											<ICONS.chevronDown size={16} />
										)
									}
									label={
										isCollapsed
											? t('folders.expand', { name: node.name })
											: t('folders.collapse', { name: node.name })
									}
									onClick={() => onToggle(node.path)}
								/>
							)}
							<button
								type="button"
								className="folder-row"
								aria-current={folderPath === node.path ? 'page' : undefined}
								onClick={() => onOpen(node.path)}
							>
								<span className="folder-row-name">{node.name}</span>
								{totalDrawings > 0 && (
									<span className="folder-row-count">{totalDrawings}</span>
								)}
							</button>
							<Menu
								label={t('folders.more', { name: node.name })}
								icon={<MoreIcon size={18} />}
								items={items}
								align="end"
							/>
						</div>
					)}
					{mode.kind === 'create' && mode.parentPath === node.path && (
						<div className="folder-subform">
							<FolderForm
								value={draft}
								refused={refused}
								submitLabel={t('folders.create')}
								onChange={onDraftChange}
								onSubmit={onSubmitCreate(node.path)}
								onCancel={onCancel}
							/>
						</div>
					)}
					{hasChildren && !isCollapsed && (
						<ul className="folder-list folder-children">
							<FolderBranch
								nodes={node.children}
								depth={depth + 1}
								folderPath={folderPath}
								collapsed={collapsed}
								mode={mode}
								draft={draft}
								refused={refused}
								onToggle={onToggle}
								onOpen={onOpen}
								onStartCreate={onStartCreate}
								onStartRename={onStartRename}
								onStartDelete={onStartDelete}
								onDraftChange={onDraftChange}
								onSubmitRename={onSubmitRename}
								onSubmitCreate={onSubmitCreate}
								onConfirmDelete={onConfirmDelete}
								onCancel={onCancel}
							/>
						</ul>
					)}
				</li>
			);
		})}
	</>
);

/**
 * The library's first column: the sources at its top (`SourcePanel`), with the
 * account panel of the one showing under them, and then the nested folder tree
 * of that source, with create, rename, and delete actions.
 */
export const Sidebar = ({
	folderPath,
	enterCode,
	onOpen,
}: Readonly<{
	folderPath: string;
	/** How many times the app's URL has asked for the code field (`useEnterCode`). */
	enterCode?: number;
	onOpen: (path: string) => void;
}>) => {
	const db = useDb();
	const tree = useFolderTree();
	const [mode, setMode] = useState<FolderMode>(IDLE);
	const [draft, setDraft] = useState('');
	const [refused, setRefused] = useState<string | undefined>(undefined);
	const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
	// Back to exactly here from the provider's consent page, minus the outcome
	// of any connect before this one.
	const returnTo = returnPath(useRouterState({ select: (state) => state.location.href }));

	const cancel = () => {
		setMode(IDLE);
		setDraft('');
		setRefused(undefined);
	};

	const onDraftChange = (value: string) => {
		setDraft(value);
		if (refused !== undefined) setRefused(undefined);
	};

	const toggle = (path: string) => {
		setCollapsed((prev) => {
			const next = new Set(prev);
			if (next.has(path)) next.delete(path);
			else next.add(path);
			return next;
		});
	};

	const submitCreate = (parentPath: string) => (event: SyntheticEvent) => {
		event.preventDefault();
		void createFolder(db, draft, { parentPath, unnamed: t('folders.unnamed') }).then((made) => {
			if (made === undefined) {
				setRefused(t('folders.exists', { name: draft.trim() }));
				return;
			}
			cancel();
			onOpen(made.path);
		});
	};

	const submitRename = (path: string) => (event: SyntheticEvent) => {
		event.preventDefault();
		void renameFolder(db, path, draft, { unnamed: t('folders.unnamed') }).then((nextPath) => {
			if (nextPath === undefined) {
				setRefused(t('folders.exists', { name: draft.trim() }));
				return;
			}
			cancel();
			if (folderPath !== ROOT && isWithin(folderPath, path)) {
				onOpen(rebasePath(folderPath, path, nextPath));
			}
		});
	};

	const confirmDelete = (path: string) => {
		void deleteFolder(db, path).then(() => {
			cancel();
			if (folderPath !== ROOT && isWithin(folderPath, path)) {
				onOpen(ROOT);
			}
		});
	};

	return (
		<div className="sidebar">
			<SourcePanel
				returnTo={returnTo}
				{...(enterCode === undefined ? {} : { enterCode })}
				account={(slot) => <AccountPanel slot={slot} />}
			/>
			<nav className="folder-nav" aria-label={t('shell.panes.folders')}>
				<ul className="folder-list">
					<li>
						<button
							type="button"
							className="folder-row"
							aria-current={folderPath === ROOT ? 'page' : undefined}
							onClick={() => onOpen(ROOT)}
						>
							{t('folders.all')}
						</button>
					</li>
					<FolderBranch
						nodes={tree ?? []}
						depth={0}
						folderPath={folderPath}
						collapsed={collapsed}
						mode={mode}
						draft={draft}
						refused={refused}
						onToggle={toggle}
						onOpen={onOpen}
						onStartCreate={(parent) => {
							setMode({ kind: 'create', parentPath: parent });
							setDraft('');
							setRefused(undefined);
						}}
						onStartRename={(node) => {
							setMode({ kind: 'rename', path: node.path });
							setDraft(node.name);
							setRefused(undefined);
						}}
						onStartDelete={(node) => {
							setMode({ kind: 'delete', node });
							setRefused(undefined);
						}}
						onDraftChange={onDraftChange}
						onSubmitRename={submitRename}
						onSubmitCreate={submitCreate}
						onConfirmDelete={confirmDelete}
						onCancel={cancel}
					/>
				</ul>
				{mode.kind === 'create' && mode.parentPath === ROOT ? (
					<FolderForm
						value={draft}
						refused={refused}
						submitLabel={t('folders.create')}
						onChange={onDraftChange}
						onSubmit={submitCreate(ROOT)}
						onCancel={cancel}
					/>
				) : (
					<button
						type="button"
						className="ghost"
						onClick={() => {
							setMode({ kind: 'create', parentPath: ROOT });
							setDraft('');
							setRefused(undefined);
						}}
					>
						{t('folders.new')}
					</button>
				)}
			</nav>
		</div>
	);
};
