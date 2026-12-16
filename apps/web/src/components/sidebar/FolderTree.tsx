import {
	ancestorPaths,
	basename,
	isWithin,
	joinPath,
	parentPath,
	rebasePath,
	ROOT,
} from '@skysa/storage';
import {
	createContext,
	type CSSProperties,
	type DragEvent,
	type KeyboardEvent,
	type ReactNode,
	type SyntheticEvent,
	useContext,
	useEffect,
	useId,
	useRef,
	useState,
} from 'react';

import { t } from '../../i18n/t.js';
import { useDb } from '../../store/database.js';
import { moveDrawing } from '../../store/drawings.js';
import {
	createFolder,
	type DeletedFolder,
	deleteFolder,
	FolderExistsError,
	moveFolder,
	renameFolder,
} from '../../store/folders.js';
import { useLibraryPrefs } from '../../store/hooks.js';
import { setFoldersOpen } from '../../store/openFolders.js';
import { setFolderPin } from '../../store/pins.js';
import {
	drawingsUnderNode,
	type FolderNode,
	folderPathsOf,
	type FolderPin,
} from '../../store/tree.js';
import { useFloatingPlacement } from '../shell/placement.js';
import { DisclosureIcon, MoreIcon } from '../ui/icons.js';
import { Menu, type MenuItem } from '../ui/Menu.js';
import { MoveDialog } from './MoveDialog.js';

/** What is dragged from the library: a folder by its path, a drawing by its id. */
export const FOLDER_TYPE = 'application/x-skysa-folder';
export const DRAWING_TYPE = 'application/x-skysa-drawing';

const SHUT: ReadonlySet<string> = new Set();

/** What the tree is asking of the user, one thing at a time. */
type Asking =
	| Readonly<{ kind: 'new'; parent: string }>
	| Readonly<{ kind: 'rename'; path: string }>
	| Readonly<{ kind: 'delete'; path: string }>
	| Readonly<{ kind: 'move'; path: string }>;

/** A field that takes the focus as it appears, the way a prompt would; Escape leaves it. */
const NameForm = ({
	initial = '',
	submitLabel,
	refused,
	onSubmit,
	onCancel,
}: Readonly<{
	initial?: string;
	submitLabel: string;
	/** Why the last name was not taken, if it was not. */
	refused: string | undefined;
	onSubmit: (name: string) => void;
	onCancel: () => void;
}>) => {
	const [name, setName] = useState(initial);
	const field = useRef<HTMLInputElement>(null);
	useEffect(() => {
		field.current?.focus();
		field.current?.select();
	}, []);
	const submit = (event: SyntheticEvent) => {
		event.preventDefault();
		onSubmit(name);
	};
	return (
		<form className="inline-form folder-form" onSubmit={submit}>
			<label>
				<span className="visually-hidden">{t('folders.name')}</span>
				<input
					ref={field}
					value={name}
					onChange={(event) => setName(event.target.value)}
					aria-invalid={refused !== undefined}
					onKeyDown={(event) => {
						if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
						event.preventDefault();
						event.stopPropagation();
						onCancel();
					}}
				/>
			</label>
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
};

/** Delete's question, in place of the row. */
const DeleteQuestion = ({
	node,
	onDelete,
	onCancel,
}: Readonly<{ node: FolderNode; onDelete: () => void; onCancel: () => void }>) => {
	const count = drawingsUnderNode(node);
	const confirm = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		confirm.current?.focus();
	}, []);
	return (
		<div
			className="inline-form folder-form"
			role="alertdialog"
			aria-label={t('folders.delete')}
		>
			<span>
				{count === 0
					? t('folders.confirmDeleteEmpty', { name: node.name })
					: t('folders.confirmDelete', { name: node.name, count })}
			</span>
			<div className="inline-actions">
				<button ref={confirm} type="button" className="primary" onClick={onDelete}>
					{t('folders.delete')}
				</button>
				<button type="button" className="ghost" onClick={onCancel}>
					{t('common.cancel')}
				</button>
			</div>
		</div>
	);
};

/** The rows the keys walk, in the order they are drawn. */
const rowsIn = (nav: HTMLElement | null): HTMLElement[] => [
	...(nav?.querySelectorAll<HTMLElement>('.folder-row') ?? []),
];

const carries = (event: DragEvent, type: string): boolean =>
	event.dataTransfer.types.includes(type);

/** Where a drag lands, if it can: a folder not into itself, nor where it is. */
const dropAllowed = (event: DragEvent, dragged: string | undefined, target: string): boolean =>
	carries(event, DRAWING_TYPE) ||
	(carries(event, FOLDER_TYPE) &&
		(dragged === undefined || (!isWithin(target, dragged) && parentPath(dragged) !== target)));

export interface FolderTreeProps {
	readonly tree: readonly FolderNode[];
	/** The folder open in the list. */
	readonly folderPath: string;
	readonly onOpen: (path: string) => void;
	/** A folder deleted, for the notice that offers it back. */
	readonly onDeleted: (deleted: DeletedFolder) => void;
	/** The root's row, which is no folder, drawn first in the same list. */
	readonly root: (drop: DropTarget) => ReactNode;
	/** New folder at the top level, asked from the foot of the list. */
	readonly adding: boolean;
	readonly onAdding: (adding: boolean) => void;
}

/** What a row needs to take a drop. */
export interface DropTarget {
	readonly over: boolean;
	readonly onDragOver: (event: DragEvent) => void;
	readonly onDragLeave: () => void;
	readonly onDrop: (event: DragEvent) => void;
}

/** What every row of the tree reads: the tree's state and its handlers. */
interface Tree {
	readonly open: ReadonlySet<string>;
	readonly asking: Asking | undefined;
	readonly refused: string | undefined;
	readonly folderPath: string;
	readonly setAsking: (asking: Asking) => void;
	readonly setFolderOpen: (path: string, isOpen: boolean) => void;
	readonly pin: (path: string, pin: FolderPin | undefined) => void;
	readonly done: () => void;
	readonly rename: (path: string, name: string) => void;
	readonly remove: (path: string) => void;
	readonly create: (parent: string, name: string) => void;
	readonly dropTarget: (target: string) => DropTarget;
	readonly onOpen: (path: string) => void;
	readonly onRowKey: (event: KeyboardEvent<HTMLButtonElement>, node: FolderNode) => void;
	readonly setDragged: (path: string | undefined) => void;
}

const TreeContext = createContext<Tree>({
	open: new Set(),
	asking: undefined,
	refused: undefined,
	folderPath: ROOT,
	setAsking: () => undefined,
	setFolderOpen: () => undefined,
	pin: () => undefined,
	done: () => undefined,
	rename: () => undefined,
	remove: () => undefined,
	create: () => undefined,
	dropTarget: () => ({
		over: false,
		onDragOver: () => undefined,
		onDragLeave: () => undefined,
		onDrop: () => undefined,
	}),
	onOpen: () => undefined,
	onRowKey: () => undefined,
	setDragged: () => undefined,
});

/** A row's `⋯` menu: what can be done to the folder, its pins as they stand. */
const menuOf = (
	node: FolderNode,
	setAsking: (asking: Asking) => void,
	pin: (path: string, pin: FolderPin | undefined) => void
): readonly MenuItem[] => [
	{
		id: 'new',
		label: t('folders.new'),
		onSelect: () => setAsking({ kind: 'new', parent: node.path }),
	},
	{
		id: 'rename',
		label: t('folders.rename'),
		onSelect: () => setAsking({ kind: 'rename', path: node.path }),
	},
	{
		id: 'move',
		label: t('folders.move'),
		onSelect: () => setAsking({ kind: 'move', path: node.path }),
	},
	...(node.pinned === 'top'
		? []
		: [
				{
					id: 'pin-top',
					label: t('folders.pinTop'),
					separatorBefore: true,
					onSelect: () => pin(node.path, 'top'),
				},
			]),
	...(node.pinned === 'bottom'
		? []
		: [
				{
					id: 'pin-bottom',
					label: t('folders.pinBottom'),
					separatorBefore: node.pinned === 'top',
					onSelect: () => pin(node.path, 'bottom'),
				},
			]),
	...(node.pinned === undefined
		? []
		: [{ id: 'unpin', label: t('folders.unpin'), onSelect: () => pin(node.path, undefined) }]),
	{
		id: 'delete',
		label: t('folders.delete'),
		danger: true,
		separatorBefore: true,
		onSelect: () => setAsking({ kind: 'delete', path: node.path }),
	},
];

/** A folder's row as it stands: its chevron, its name and count, and its menu. */
const FolderItem = ({
	node,
	depth,
	isOpen,
}: Readonly<{ node: FolderNode; depth: number; isOpen: boolean }>) => {
	const { folderPath, setAsking, setFolderOpen, pin, dropTarget, onOpen, onRowKey, setDragged } =
		useContext(TreeContext);
	const countId = useId();
	const pinnedId = useId();
	const hasChildren = node.children.length > 0;
	const drop = dropTarget(node.path);
	const items = menuOf(node, setAsking, pin);
	return (
		<div
			className="folder-item"
			data-drop={drop.over || undefined}
			data-pinned={node.pinned}
			style={{ '--depth': depth } as CSSProperties}
			onDragOver={drop.onDragOver}
			onDragLeave={drop.onDragLeave}
			onDrop={drop.onDrop}
		>
			{hasChildren && (
				<button
					type="button"
					className="folder-disclosure"
					tabIndex={-1}
					aria-label={t('folders.inside', { name: node.name })}
					aria-expanded={isOpen}
					onClick={() => setFolderOpen(node.path, !isOpen)}
				>
					<DisclosureIcon open={isOpen} />
				</button>
			)}
			<button
				type="button"
				className="folder-row"
				data-path={node.path}
				aria-current={folderPath === node.path ? 'page' : undefined}
				aria-expanded={hasChildren ? isOpen : undefined}
				aria-describedby={node.pinned === undefined ? countId : `${countId} ${pinnedId}`}
				draggable
				onDragStart={(event) => {
					event.dataTransfer.setData(FOLDER_TYPE, node.path);
					event.dataTransfer.effectAllowed = 'move';
					setDragged(node.path);
				}}
				onDragEnd={() => setDragged(undefined)}
				onClick={() => onOpen(node.path)}
				onKeyDown={(event) => onRowKey(event, node)}
			>
				<span className="folder-row-name">{node.name}</span>
				<span className="folder-row-count" aria-hidden="true">
					{drawingsUnderNode(node)}
				</span>
			</button>
			<span id={countId} hidden>
				{t('folders.count', { count: drawingsUnderNode(node) })}
			</span>
			{node.pinned !== undefined && (
				<span id={pinnedId} hidden>
					{node.pinned === 'top' ? t('folders.pinnedTop') : t('folders.pinnedBottom')}
				</span>
			)}
			<Menu
				label={t('folders.more', { name: node.name })}
				icon={<MoreIcon />}
				items={items}
				align="end"
			/>
		</div>
	);
};

const FolderRow = ({ node, depth }: Readonly<{ node: FolderNode; depth: number }>) => {
	const { open, asking, refused, done, rename, remove, create } = useContext(TreeContext);
	const isOpen = node.children.length > 0 && open.has(node.path);
	const here = asking !== undefined && 'path' in asking && asking.path === node.path;
	return (
		<li>
			{here && asking.kind === 'rename' ? (
				<NameForm
					initial={node.name}
					submitLabel={t('folders.save')}
					refused={refused}
					onSubmit={(name) => rename(node.path, name)}
					onCancel={done}
				/>
			) : here && asking.kind === 'delete' ? (
				<DeleteQuestion node={node} onDelete={() => remove(node.path)} onCancel={done} />
			) : (
				<FolderItem node={node} depth={depth} isOpen={isOpen} />
			)}
			{(isOpen || (asking?.kind === 'new' && asking.parent === node.path)) && (
				<ul>
					{asking?.kind === 'new' && asking.parent === node.path && (
						<li>
							<NameForm
								submitLabel={t('folders.create')}
								refused={refused}
								onSubmit={(name) => create(node.path, name)}
								onCancel={done}
							/>
						</li>
					)}
					{isOpen &&
						node.children.map((child) => (
							<FolderRow key={child.path} node={child} depth={depth + 1} />
						))}
				</ul>
			)}
		</li>
	);
};

/**
 * The folders as a tree (docs/decisions/0007-folders.md; skysa-notes' record
 * 0004): a folder with folders inside it lists them only while it is open,
 * which its chevron, or Right and Left on its row, do; each row counts every
 * drawing under it; and each has a `⋯` menu, New folder, Rename, Move… and
 * Delete. Moving is a command in the menu, a dialog of destinations, and a
 * drag of a row onto another, as of a drawing from the list onto a folder.
 */
export const FolderTree = ({
	tree,
	folderPath,
	onOpen,
	onDeleted,
	root,
	adding,
	onAdding,
}: FolderTreeProps) => {
	const db = useDb();
	const placement = useFloatingPlacement();
	const nav = useRef<HTMLUListElement>(null);
	const prefs = useLibraryPrefs();
	const connectionId = prefs?.connectionId;
	const open = prefs?.open ?? SHUT;
	const [asking, setAsking] = useState<Asking | undefined>(undefined);
	const [refused, setRefused] = useState<string | undefined>(undefined);
	const [said, setSaid] = useState<string | undefined>(undefined);
	const [dragged, setDragged] = useState<string | undefined>(undefined);
	const [over, setOver] = useState<string | undefined>(undefined);

	// The folder opened is always reachable: those it is in open, once for
	// each opening, so shutting one afterwards stays done (skysa-notes'
	// record 0004). Kept on this device, per source (`store/openFolders.ts`).
	useEffect(() => {
		const inside = ancestorPaths(folderPath);
		if (connectionId === undefined || inside.length === 0) return;
		// Best effort: a folder left shut is opened by a click.
		void setFoldersOpen(db, connectionId, inside, true).catch(() => undefined);
	}, [db, connectionId, folderPath]);

	const setFolderOpen = (path: string, isOpen: boolean) => {
		if (connectionId !== undefined) void setFoldersOpen(db, connectionId, [path], isOpen);
	};

	const pin = (path: string, end: FolderPin | undefined) => {
		if (connectionId === undefined) return;
		setSaid(undefined);
		void setFolderPin(db, connectionId, path, end).catch(() => setSaid(t('folders.failed')));
	};

	const done = () => {
		setAsking(undefined);
		setRefused(undefined);
	};

	/** Said in the form where one is open, and under the tree where none is. */
	const failed = (error: unknown, name: string, inForm: boolean) => {
		const words =
			error instanceof FolderExistsError
				? t('folders.exists', { name: error.folderName || name })
				: t('folders.failed');
		if (inForm) setRefused(words);
		else setSaid(words);
	};

	/** The open folder, where a folder it is in has moved. */
	const follow = (from: string, to: string) => {
		if (isWithin(folderPath, from)) onOpen(rebasePath(folderPath, from, to));
	};

	const create = (parent: string, name: string) => {
		setSaid(undefined);
		void createFolder(db, name, { parentPath: parent, unnamed: t('folders.unnamed') }).then(
			(made) => {
				if (made === undefined) {
					setRefused(t('folders.exists', { name: name.trim() }));
					return;
				}
				done();
				onAdding(false);
				if (parent !== ROOT) setFolderOpen(parent, true);
				onOpen(made.path);
			},
			(error: unknown) => failed(error, name, true)
		);
	};

	const rename = (path: string, name: string) => {
		setSaid(undefined);
		void renameFolder(db, path, name, { unnamed: t('folders.unnamed') }).then(
			(to) => {
				done();
				follow(path, to);
			},
			(error: unknown) => failed(error, name, true)
		);
	};

	const move = (path: string, to: string) => {
		setSaid(undefined);
		const target = joinPath(to, basename(path));
		void moveFolder(db, path, target).then(
			() => {
				done();
				if (to !== ROOT) setFolderOpen(to, true);
				follow(path, target);
			},
			(error: unknown) => {
				done();
				failed(error, basename(path), false);
			}
		);
	};

	const remove = (path: string) => {
		setSaid(undefined);
		void deleteFolder(db, path).then(
			(deleted) => {
				done();
				onDeleted(deleted);
				if (isWithin(folderPath, path)) onOpen(parentPath(path));
			},
			(error: unknown) => {
				done();
				failed(error, basename(path), false);
			}
		);
	};

	/** A drop onto `target`: a folder moved into it, or a drawing. */
	const dropTarget = (target: string): DropTarget => ({
		over: over === target,
		onDragOver: (event) => {
			if (!dropAllowed(event, dragged, target)) return;
			event.preventDefault();
			setOver(target);
		},
		onDragLeave: () => setOver((current) => (current === target ? undefined : current)),
		onDrop: (event) => {
			setOver(undefined);
			const folder = event.dataTransfer.getData(FOLDER_TYPE);
			const drawing = event.dataTransfer.getData(DRAWING_TYPE);
			if (folder === '' && drawing === '') return;
			event.preventDefault();
			if (folder !== '') {
				if (isWithin(target, folder)) {
					setSaid(t('folders.intoItself'));
					return;
				}
				if (parentPath(folder) !== target) move(folder, target);
				return;
			}
			setSaid(undefined);
			void moveDrawing(db, drawing, target).catch(() => setSaid(t('folders.failed')));
		},
	});

	const onRowKey = (event: KeyboardEvent<HTMLButtonElement>, node: FolderNode) => {
		if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
		const rows = rowsIn(nav.current);
		const at = rows.indexOf(event.currentTarget);
		const isOpen = open.has(node.path);
		const go = (row: HTMLElement | undefined) => {
			if (row === undefined) return;
			event.preventDefault();
			row.focus();
		};
		const hasChildren = node.children.length > 0;
		switch (event.key) {
			case 'ArrowRight':
				if (!hasChildren) return;
				event.preventDefault();
				if (isOpen) go(rows[at + 1]);
				else setFolderOpen(node.path, true);
				return;
			case 'ArrowLeft':
				if (hasChildren && isOpen) {
					event.preventDefault();
					setFolderOpen(node.path, false);
					return;
				}
				go(rows.find((row) => row.dataset.path === parentPath(node.path)));
				return;
			case 'ArrowDown':
				go(rows[at + 1]);
				return;
			case 'ArrowUp':
				go(rows[at - 1]);
				return;
			default:
		}
	};

	const destinationsFor = (path: string): string[] =>
		[ROOT, ...folderPathsOf(tree)].filter(
			(each) => !isWithin(each, path) && each !== parentPath(path)
		);

	const moving = asking?.kind === 'move' ? asking.path : undefined;

	const context: Tree = {
		open,
		asking,
		refused,
		folderPath,
		setAsking,
		setFolderOpen,
		pin,
		done,
		rename,
		remove,
		create,
		dropTarget,
		onOpen,
		onRowKey,
		setDragged,
	};

	return (
		<TreeContext value={context}>
			<ul ref={nav} className="folder-list">
				{root(dropTarget(ROOT))}
				{tree.map((node) => (
					<FolderRow key={node.path} node={node} depth={0} />
				))}
			</ul>
			{said !== undefined && (
				<p className="form-error" role="alert">
					{said}
				</p>
			)}
			{adding ? (
				<NameForm
					submitLabel={t('folders.create')}
					refused={refused}
					onSubmit={(name) => create(ROOT, name)}
					onCancel={() => {
						setRefused(undefined);
						onAdding(false);
					}}
				/>
			) : (
				<button type="button" className="ghost folder-new" onClick={() => onAdding(true)}>
					{t('folders.new')}
				</button>
			)}
			{moving !== undefined && (
				<MoveDialog
					placement={placement}
					name={basename(moving)}
					destinations={destinationsFor(moving)}
					onMove={(to) => move(moving, to)}
					onClose={done}
				/>
			)}
		</TreeContext>
	);
};
