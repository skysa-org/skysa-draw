import type { Dispatch, RefObject } from 'react';

import { useSearchKey } from '../components/search/useSearchKey.js';
import { areShortcutsSuspended } from '../components/ui/modalState.js';
import { useListener } from '../hooks/useListener.js';
import type { EditorDocument } from './document/model.js';
import type { EditorAction } from './editorState.js';
import { type EditAction, editActionFor, isTyping, SHORTCUTS_KEY, toolFor } from './keys.js';
import { toolById } from './tools/index.js';
import type { ToolId } from './tools/types.js';
import type { ViewportHandle } from './types.js';
import { IS_MAC } from './viewport/pointer.js';

type KeyContext = Readonly<{
	document: EditorDocument | undefined;
	viewport: ViewportHandle | null;
	dispatch: Dispatch<EditorAction>;
}>;

const withDocument = (
	document: EditorDocument | undefined,
	act: (document: EditorDocument) => void
): boolean => {
	if (document === undefined) return false;
	act(document);
	return true;
};

const withViewport = (
	viewport: ViewportHandle | null,
	act: (viewport: ViewportHandle) => void
): boolean => {
	if (viewport === null) return false;
	act(viewport);
	return true;
};

const always = (act: () => void): boolean => {
	act();
	return true;
};

const EDIT_ACTIONS: Readonly<Record<EditAction, (context: KeyContext) => boolean>> = {
	undo: ({ document }) => withDocument(document, (open) => open.undo()),
	redo: ({ document }) => withDocument(document, (open) => open.redo()),
	fit: ({ viewport }) => withViewport(viewport, (view) => view.fit()),
	actualSize: ({ viewport }) => withViewport(viewport, (view) => view.actualSize()),
	zoomIn: ({ viewport }) => withViewport(viewport, (view) => view.zoomIn()),
	zoomOut: ({ viewport }) => withViewport(viewport, (view) => view.zoomOut()),
	delete: () => false,
	escape: () => false,
	commit: () => false,
	selectAll: () => false,
	deselect: () => false,
	selectInverse: () => false,
	feather: () => false,
	layerViaCut: () => false,
	fillArea: () => false,
	fillAreaStroke: () => false,
	fillDialog: () => false,
	duplicate: () => false,
	sizeUp: ({ dispatch }) => always(() => dispatch({ type: 'adjustSize', steps: 1 })),
	sizeDown: ({ dispatch }) => always(() => dispatch({ type: 'adjustSize', steps: -1 })),
	swapColors: ({ dispatch }) => always(() => dispatch({ type: 'swapColors' })),
	resetColors: ({ dispatch }) => always(() => dispatch({ type: 'resetColors' })),
	toggleSnap: ({ dispatch }) => always(() => dispatch({ type: 'toggleSnap' })),
	newLayer: ({ viewport }) => viewport?.perform('newLayer') ?? false,
};

/**
 * Keys on every size (docs/decisions/0004-the-interface.md): a letter per
 * tool, and the editing keys, from the one map in `keys.ts`. A key something
 * else has handled already — a sheet's Escape, a layer row's Delete — is left
 * alone, and so is one typed into a field.
 */
export const useEditorKeys = (
	document: EditorDocument | undefined,
	viewport: RefObject<ViewportHandle | null>,
	dispatch: Dispatch<EditorAction>,
	toolId: ToolId,
	onShortcuts?: () => void
) => {
	const onKeyDown = (event: KeyboardEvent) => {
		if (
			event.defaultPrevented ||
			event.isComposing ||
			areShortcutsSuspended() ||
			isTyping(event.target)
		)
			return;
		if (
			event.key === SHORTCUTS_KEY &&
			!event.ctrlKey &&
			!event.metaKey &&
			!event.altKey &&
			onShortcuts !== undefined
		) {
			event.preventDefault();
			onShortcuts();
			return;
		}
		const nextTool = toolFor(event, IS_MAC, toolId);
		if (nextTool !== undefined) {
			if (toolById(nextTool) === undefined) return;
			event.preventDefault();
			dispatch({ type: 'setTool', toolId: nextTool });
			return;
		}
		const action = editActionFor(event, IS_MAC);
		if (action === undefined) return;
		const context = { document, viewport: viewport.current, dispatch };
		if (EDIT_ACTIONS[action](context)) event.preventDefault();
	};
	useListener('window', 'keydown', onKeyDown);
};

/**
 * `Mod+Shift+F` in the editor (`useSearchKey`): the search is the library's,
 * so the editor opens the library's drawer, or on compact, where the library
 * is the screen before the drawing, goes back to it; and `onSearch` tells the
 * library to put the cursor in its field (docs/decisions/0009-the-sources-bar.md).
 */
export const useLibrarySearchKey = (
	onSearch: (() => void) | undefined,
	compact: boolean,
	onBack: () => void,
	openLibrary: () => void
): void =>
	useSearchKey(
		onSearch === undefined
			? undefined
			: () => {
					if (compact) onBack();
					else openLibrary();
					onSearch();
				}
	);
