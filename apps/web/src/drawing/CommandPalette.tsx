import {
	type Dispatch,
	type KeyboardEvent as ReactKeyboardEvent,
	type RefObject,
	useEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { createPortal } from 'react-dom';

import { IconButton } from '../components/ui/IconButton.js';
import { CloseIcon } from '../components/ui/icons.js';
import { t } from '../i18n/t.js';
import type { DocumentSnapshot } from './document/model.js';
import type { EditorAction } from './editorState.js';
import { plainKeyFor, shortcutFor, shortcutLabel } from './keys.js';
import { toolById } from './tools/index.js';
import { TOOL_IDS } from './tools/types.js';
import type { ViewportHandle } from './types.js';

/**
 * One searchable list of everything the editor can be asked to do and every
 * keyboard shortcut (`keys.ts`, `TOOL_KEYS`), opened with ⌘K / Ctrl+K, `?`,
 * or TopBar → More → Keyboard shortcuts. Every tool and action shortcut is
 * generated directly from `keys.ts` and `TOOL_KEYS` so the reference never
 * drifts from the actual bindings.
 */

export type PaletteCommand = Readonly<{
	id: string;
	label: string;
	group: string;
	shortcut?: string;
	enabled: boolean;
	run?: () => void;
}>;

export type PaletteCommandDeps = Readonly<{
	isMac: boolean;
	hasDocument: boolean;
	canUndo: boolean;
	canRedo: boolean;
	dispatch: Dispatch<EditorAction>;
	viewport: () => ViewportHandle | null;
	onUndo: () => void;
	onRedo: () => void;
	onToggleLayers: () => void;
	onOpenLibrary: () => void;
	onExport?: () => void;
	onPlacePicture?: () => void;
}>;

/**
 * Every tool in `TOOL_IDS` that is registered, paired with its letter from
 * `TOOL_KEYS`, plus every editing, selection, layer, color, view, and file
 * command wired to its shortcut from `keys.ts`.
 */
export const buildPaletteCommands = ({
	isMac,
	hasDocument,
	canUndo,
	canRedo,
	dispatch,
	viewport,
	onUndo,
	onRedo,
	onToggleLayers,
	onOpenLibrary,
	onExport,
	onPlacePicture,
}: PaletteCommandDeps): readonly PaletteCommand[] => {
	const toolsGroup = t('palette.groups.tools');
	const editGroup = t('palette.groups.edit');
	const selectionGroup = t('palette.groups.selection');
	const layersGroup = t('palette.groups.layers');
	const colorGroup = t('palette.groups.color');
	const viewGroup = t('palette.groups.view');
	const fileGroup = t('palette.groups.file');

	const toolCommands: readonly PaletteCommand[] = TOOL_IDS.filter(
		(id) => toolById(id) !== undefined
	).map((id) => ({
		id: `tool.${id}`,
		label: t(`tools.${id}`),
		group: toolsGroup,
		shortcut: shortcutLabel(id),
		enabled: hasDocument,
		run: () => dispatch({ type: 'setTool', toolId: id }),
	}));

	const editCommands: readonly PaletteCommand[] = [
		{
			id: 'edit.undo',
			label: t('editor.undo'),
			group: editGroup,
			shortcut: shortcutFor('undo', isMac),
			enabled: hasDocument && canUndo,
			run: onUndo,
		},
		{
			id: 'edit.redo',
			label: t('editor.redo'),
			group: editGroup,
			shortcut: shortcutFor('redo', isMac),
			enabled: hasDocument && canRedo,
			run: onRedo,
		},
		{
			id: 'edit.delete',
			label: t('selection.actions.delete'),
			group: editGroup,
			shortcut: shortcutFor('delete', isMac),
			enabled: hasDocument,
			run: () => {
				viewport()?.perform('delete');
			},
		},
		{
			id: 'edit.sizeUp',
			label: t('palette.commands.sizeUp'),
			group: editGroup,
			shortcut: plainKeyFor('sizeUp'),
			enabled: hasDocument,
			run: () => dispatch({ type: 'adjustSize', steps: 1 }),
		},
		{
			id: 'edit.sizeDown',
			label: t('palette.commands.sizeDown'),
			group: editGroup,
			shortcut: plainKeyFor('sizeDown'),
			enabled: hasDocument,
			run: () => dispatch({ type: 'adjustSize', steps: -1 }),
		},
		{
			id: 'edit.toggleSnap',
			label: t('palette.commands.toggleSnap'),
			group: editGroup,
			shortcut: shortcutFor('toggleSnap', isMac),
			enabled: hasDocument,
			run: () => dispatch({ type: 'toggleSnap' }),
		},
		{
			id: 'edit.commit',
			label: t('palette.commands.commit'),
			group: editGroup,
			shortcut: shortcutFor('commit', isMac),
			enabled: false,
		},
		{
			id: 'edit.escape',
			label: t('palette.commands.escape'),
			group: editGroup,
			shortcut: shortcutFor('escape', isMac),
			enabled: false,
		},
	];

	const selectionCommands: readonly PaletteCommand[] = [
		{
			id: 'selection.selectAll',
			label: t('selection.actions.selectAll'),
			group: selectionGroup,
			shortcut: shortcutFor('selectAll', isMac),
			enabled: hasDocument,
			run: () => {
				viewport()?.perform('selectAll');
			},
		},
		{
			id: 'selection.deselect',
			label: t('selection.actions.deselect'),
			group: selectionGroup,
			shortcut: shortcutFor('deselect', isMac),
			enabled: hasDocument,
			run: () => {
				viewport()?.perform('deselect');
			},
		},
		{
			id: 'selection.selectInverse',
			label: t('selection.actions.selectInverse'),
			group: selectionGroup,
			shortcut: shortcutFor('selectInverse', isMac),
			enabled: hasDocument,
			run: () => {
				viewport()?.perform('selectInverse');
			},
		},
		{
			id: 'selection.feather',
			label: t('selection.actions.feather'),
			group: selectionGroup,
			shortcut: shortcutFor('feather', isMac),
			enabled: hasDocument,
			run: () => {
				viewport()?.perform('feather');
			},
		},
		{
			id: 'selection.layerViaCut',
			label: t('selection.actions.layerViaCut'),
			group: selectionGroup,
			shortcut: shortcutFor('layerViaCut', isMac),
			enabled: hasDocument,
			run: () => {
				viewport()?.perform('layerViaCut');
			},
		},
		{
			id: 'selection.fillDialog',
			label: t('selection.actions.fillDialog'),
			group: selectionGroup,
			shortcut: shortcutFor('fillDialog', isMac),
			enabled: hasDocument,
			run: () => {
				viewport()?.perform('fillDialog');
			},
		},
		{
			id: 'selection.fillArea',
			label: t('selection.actions.fill'),
			group: selectionGroup,
			shortcut: shortcutFor('fillArea', isMac),
			enabled: hasDocument,
			run: () => {
				viewport()?.perform('fill');
			},
		},
		{
			id: 'selection.fillAreaStroke',
			label: t('selection.actions.fillWithStroke'),
			group: selectionGroup,
			shortcut: shortcutFor('fillAreaStroke', isMac),
			enabled: hasDocument,
			run: () => {
				viewport()?.perform('fillWithStroke');
			},
		},
		{
			id: 'selection.nudge',
			label: t('palette.commands.nudge'),
			group: selectionGroup,
			shortcut: t('palette.keys.arrows'),
			enabled: false,
		},
		{
			id: 'selection.nudgeFast',
			label: t('palette.commands.nudgeFast'),
			group: selectionGroup,
			shortcut: isMac ? t('palette.keys.macShiftArrows') : t('palette.keys.shiftArrows'),
			enabled: false,
		},
	];

	const layerCommands: readonly PaletteCommand[] = [
		{
			id: 'layers.new',
			label: t('selection.actions.newLayer'),
			group: layersGroup,
			shortcut: shortcutFor('newLayer', isMac),
			enabled: hasDocument,
			run: () => {
				viewport()?.perform('newLayer');
			},
		},
		{
			id: 'layers.duplicate',
			label: t('selection.actions.duplicateLayer'),
			group: layersGroup,
			shortcut: shortcutFor('duplicate', isMac),
			enabled: hasDocument,
			run: () => {
				viewport()?.perform('duplicateLayer');
			},
		},
		{
			id: 'layers.toggle',
			label: t('palette.commands.toggleLayers'),
			group: layersGroup,
			enabled: hasDocument,
			run: onToggleLayers,
		},
	];

	const colorCommands: readonly PaletteCommand[] = [
		{
			id: 'color.swap',
			label: t('editor.color.swap'),
			group: colorGroup,
			shortcut: shortcutFor('swapColors', isMac),
			enabled: hasDocument,
			run: () => dispatch({ type: 'swapColors' }),
		},
		{
			id: 'color.reset',
			label: t('palette.commands.resetColors'),
			group: colorGroup,
			shortcut: shortcutFor('resetColors', isMac),
			enabled: hasDocument,
			run: () => dispatch({ type: 'resetColors' }),
		},
		{
			id: 'color.toggle',
			label: t('palette.commands.toggleColor'),
			group: colorGroup,
			enabled: hasDocument,
			run: () => dispatch({ type: 'togglePanel', panel: 'color' }),
		},
	];

	const viewCommands: readonly PaletteCommand[] = [
		{
			id: 'view.fit',
			label: t('editor.zoom.fit'),
			group: viewGroup,
			shortcut: shortcutFor('fit', isMac),
			enabled: hasDocument,
			run: () => {
				viewport()?.fit();
			},
		},
		{
			id: 'view.actualSize',
			label: t('editor.zoom.actual'),
			group: viewGroup,
			shortcut: shortcutFor('actualSize', isMac),
			enabled: hasDocument,
			run: () => {
				viewport()?.actualSize();
			},
		},
		{
			id: 'view.zoomIn',
			label: t('editor.zoom.in'),
			group: viewGroup,
			shortcut: shortcutFor('zoomIn', isMac),
			enabled: hasDocument,
			run: () => {
				viewport()?.zoomIn();
			},
		},
		{
			id: 'view.zoomOut',
			label: t('editor.zoom.out'),
			group: viewGroup,
			shortcut: shortcutFor('zoomOut', isMac),
			enabled: hasDocument,
			run: () => {
				viewport()?.zoomOut();
			},
		},
		{
			id: 'view.pan',
			label: t('palette.commands.pan'),
			group: viewGroup,
			shortcut: t('palette.keys.space'),
			enabled: false,
		},
	];

	const fileCommands: readonly PaletteCommand[] = [
		{
			id: 'file.placePicture',
			label: t('editor.placePicture'),
			group: fileGroup,
			enabled: onPlacePicture !== undefined,
			run: onPlacePicture,
		},
		{
			id: 'file.export',
			label: t('editor.export'),
			group: fileGroup,
			enabled: onExport !== undefined,
			run: onExport,
		},
		{
			id: 'file.library',
			label: t('editor.library'),
			group: fileGroup,
			enabled: true,
			run: onOpenLibrary,
		},
	];

	return [
		...toolCommands,
		...editCommands,
		...selectionCommands,
		...layerCommands,
		...colorCommands,
		...viewCommands,
		...fileCommands,
	];
};

/** Every typed word must appear in the command's label, group, or shortcut. */
const matching = (
	commands: readonly PaletteCommand[],
	query: string
): readonly PaletteCommand[] => {
	const words = query
		.toLowerCase()
		.split(/\s+/)
		.filter((word) => word !== '');
	if (words.length === 0) return commands;
	return commands.filter((command) => {
		const haystack =
			`${command.label} ${command.group} ${command.shortcut ?? ''}`.toLowerCase();
		return words.every((word) => haystack.includes(word));
	});
};

const firstUsable = (commands: readonly PaletteCommand[]): number => {
	const index = commands.findIndex((command) => command.enabled && command.run !== undefined);
	return index === -1 ? 0 : index;
};

export type CommandPaletteProps = Readonly<{
	commands: readonly PaletteCommand[];
	onClose: () => void;
}>;

/**
 * Mounted only while open so the search query always starts fresh.
 * Traps focus between the search input and close button, closes on Escape or
 * backdrop click, and prevents keyboard events from reaching canvas listeners
 * while open.
 */
export const CommandPalette = ({ commands, onClose }: CommandPaletteProps) => {
	const [query, setQuery] = useState('');
	const [at, setAt] = useState<number | null>(null);
	const dialogRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const closeRef = useRef<HTMLButtonElement>(null);
	const pressedBackdrop = useRef(false);

	const shown = useMemo(() => matching(commands, query), [commands, query]);
	const cursor = shown.length === 0 ? 0 : Math.min(at ?? firstUsable(shown), shown.length - 1);
	const active = shown[cursor];

	// Focus the search field on mount and restore focus to what opened the palette on unmount.
	useEffect(() => {
		const opener = document.activeElement;
		const dialog = dialogRef.current;
		inputRef.current?.focus();
		return () => {
			const current = document.activeElement;
			const lost =
				current === null ||
				current === document.body ||
				(dialog !== null && dialog.contains(current));
			if (lost && opener instanceof HTMLElement && opener.isConnected) opener.focus();
		};
	}, []);

	// Keep the active row scrolled into view when navigating with arrow keys.
	useEffect(() => {
		if (active === undefined) return;
		const row = document.getElementById(`palette-${active.id}`);
		if (typeof row?.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
	}, [active]);

	// Close on Escape, trap Tab inside the dialog, and prevent any keydown while
	// open from reaching window canvas listeners (`Viewport`, `useEditorKeys`, tool listeners).
	useEffect(() => {
		const onCapture = (event: KeyboardEvent) => {
			if (event.isComposing) return;
			if (event.key === 'Escape') {
				event.preventDefault();
				event.stopPropagation();
				onClose();
				return;
			}
			if (event.key === 'Tab') {
				event.preventDefault();
				event.stopPropagation();
				const target =
					document.activeElement === inputRef.current
						? closeRef.current
						: inputRef.current;
				target?.focus();
				return;
			}
			const inside =
				dialogRef.current !== null &&
				event.target instanceof Node &&
				dialogRef.current.contains(event.target);
			if (!inside) {
				event.preventDefault();
				event.stopPropagation();
			}
		};
		const onDocumentBubble = (event: KeyboardEvent) => {
			event.stopPropagation();
		};
		window.addEventListener('keydown', onCapture, true);
		document.addEventListener('keydown', onDocumentBubble);
		return () => {
			window.removeEventListener('keydown', onCapture, true);
			document.removeEventListener('keydown', onDocumentBubble);
		};
	}, [onClose]);

	const choose = (command: PaletteCommand) => {
		if (!command.enabled || command.run === undefined) return;
		onClose();
		command.run();
	};

	const onInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			setAt(shown.length === 0 ? 0 : (cursor + 1) % shown.length);
			return;
		}
		if (event.key === 'ArrowUp') {
			event.preventDefault();
			setAt(shown.length === 0 ? 0 : (cursor - 1 + shown.length) % shown.length);
			return;
		}
		if (event.key === 'Enter') {
			if (event.nativeEvent.isComposing) return;
			event.preventDefault();
			if (active !== undefined) choose(active);
		}
	};

	return createPortal(
		<div
			className="palette-backdrop"
			role="presentation"
			onPointerDown={(event) => {
				pressedBackdrop.current = event.target === event.currentTarget;
			}}
			onClick={(event) => {
				if (event.target === event.currentTarget && pressedBackdrop.current) onClose();
				pressedBackdrop.current = false;
			}}
		>
			<div
				ref={dialogRef}
				className="palette"
				role="dialog"
				aria-modal="true"
				aria-label={t('palette.title')}
			>
				<div className="palette-header">
					<input
						ref={inputRef}
						type="text"
						className="palette-field"
						aria-label={t('palette.search')}
						placeholder={t('palette.placeholder')}
						value={query}
						onChange={(event) => {
							setQuery(event.target.value);
							setAt(null);
						}}
						onKeyDown={onInputKeyDown}
						role="combobox"
						aria-expanded={shown.length > 0}
						aria-controls={shown.length > 0 ? 'palette-list' : undefined}
						aria-activedescendant={
							active === undefined ? undefined : `palette-${active.id}`
						}
					/>
					<IconButton
						ref={closeRef}
						icon={<CloseIcon />}
						label={t('palette.close')}
						onClick={onClose}
					/>
				</div>

				{shown.length === 0 ? (
					<p className="muted palette-empty" role="status">
						{t('palette.noMatch', { query })}
					</p>
				) : (
					<ul id="palette-list" role="listbox" aria-label={t('palette.title')}>
						{shown.map((command, index) => (
							<li
								key={command.id}
								id={`palette-${command.id}`}
								role="option"
								aria-selected={index === cursor}
								aria-disabled={
									command.enabled && command.run !== undefined ? undefined : true
								}
								className={index === cursor ? 'palette-row active' : 'palette-row'}
								onPointerDown={(event) => {
									if (event.button !== 0) return;
									event.preventDefault();
									choose(command);
								}}
								onPointerMove={() => {
									if (index !== cursor) setAt(index);
								}}
							>
								<span className="palette-label">{command.label}</span>
								<span className="palette-group">{command.group}</span>
								{command.shortcut !== undefined && (
									<kbd className="palette-chord">{command.shortcut}</kbd>
								)}
							</li>
						))}
					</ul>
				)}
			</div>
		</div>,
		document.body
	);
};

export type EditorPaletteProps = Readonly<
	Omit<PaletteCommandDeps, 'viewport' | 'canUndo' | 'canRedo'> & {
		open: boolean;
		snapshot: DocumentSnapshot | undefined;
		viewport: RefObject<ViewportHandle | null>;
		onClose: () => void;
	}
>;

/** Mounted only while open; builds the editor's command list on demand. */
export const EditorPalette = ({
	open,
	snapshot,
	viewport,
	onClose,
	...deps
}: EditorPaletteProps) => {
	if (!open) return null;
	const commands = buildPaletteCommands({
		...deps,
		canUndo: snapshot?.canUndo ?? false,
		canRedo: snapshot?.canRedo ?? false,
		viewport: () => viewport.current,
	});
	return <CommandPalette commands={commands} onClose={onClose} />;
};
