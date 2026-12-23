import { useMemo } from 'react';

import type { MenuItem } from '../components/ui/Menu.js';
import { t } from '../i18n/t.js';
import type { LayerInfo } from './document/model.js';
import { type EditAction, shortcutFor } from './keys.js';
import type { Region, ToolId } from './tools/types.js';

export const SELECTION_ACTIONS = [
	'deselect',
	'selectInverse',
	'feather',
	'modify',
	'transformSelection',
	'applyTransform',
	'cancelTransform',
	'arrange',
	'bringToFront',
	'bringForward',
	'sendBackward',
	'sendToBack',
	'duplicateElements',
	'layerViaCopy',
	'layerViaCut',
	'fillDialog',
	'fill',
	'fillWithStroke',
	'clear',
	'crop',
	'delete',
	'selectAll',
	'undo',
	'redo',
	'newLayer',
	'duplicateLayer',
] as const;

export type SelectionActionId = (typeof SELECTION_ACTIONS)[number];

/** The tools that work on a selection: picking one keeps it, and the options strip shows its actions. */
export const SELECTION_TOOLS: ReadonlySet<ToolId> = new Set(['select', 'marquee', 'lasso', 'wand']);

/** What the list is built from. */
export type SelectionFacts = Readonly<{
	/** The area selection, or none. */
	region: Region | undefined;
	/** How many elements are selected on the active layer. */
	elements: number;
	layer: LayerInfo | undefined;
	canUndo: boolean;
	canRedo: boolean;
	/**
	 * Whether the area's outline is being transformed (Transform selection):
	 * the list is then its Apply and Cancel alone, as Photoshop's options bar
	 * shows its commit and cancel while a transform is under way.
	 */
	transforming?: boolean;
}>;

/**
 * Which list there is: the elements' where some are selected on a vector
 * layer, which is what the user picked last there, else the area's where there
 * is one, else the one for nothing selected.
 */
export type SelectionMode = 'elements' | 'area' | 'nothing';

export const selectionModeOf = (facts: SelectionFacts): SelectionMode => {
	if (facts.elements > 0 && facts.layer?.kind === 'vector') return 'elements';
	return facts.region === undefined ? 'nothing' : 'area';
};

const readable = (layer: LayerInfo | undefined): boolean =>
	layer?.kind === 'raster' && !layer.hidden;

const paintable = (layer: LayerInfo | undefined): boolean =>
	readable(layer) && layer?.locked !== true;

const editable = (layer: LayerInfo | undefined): boolean =>
	layer !== undefined && !layer.locked && !layer.hidden;

const KEYS: Readonly<Partial<Record<SelectionActionId, EditAction>>> = {
	deselect: 'deselect',
	selectInverse: 'selectInverse',
	feather: 'feather',
	applyTransform: 'commit',
	cancelTransform: 'escape',
	layerViaCopy: 'duplicate',
	layerViaCut: 'layerViaCut',
	fillDialog: 'fillDialog',
	fill: 'fillArea',
	fillWithStroke: 'fillAreaStroke',
	clear: 'delete',
	delete: 'delete',
	selectAll: 'selectAll',
	undo: 'undo',
	redo: 'redo',
	newLayer: 'newLayer',
	duplicateLayer: 'duplicate',
};

type Entry = Readonly<{
	id: SelectionActionId;
	enabled: boolean;
	separatorBefore?: boolean;
	submenu?: readonly Entry[];
}>;

const areaEntries = (facts: SelectionFacts, region: Region): readonly Entry[] => {
	const pixels = paintable(facts.layer);
	return [
		{ id: 'deselect', enabled: true },
		{ id: 'selectInverse', enabled: true },
		{ id: 'modify', enabled: true },
		{ id: 'transformSelection', enabled: !region.inverted },
		{ id: 'layerViaCopy', enabled: readable(facts.layer), separatorBefore: true },
		{ id: 'layerViaCut', enabled: pixels },
		{ id: 'fillDialog', enabled: pixels, separatorBefore: true },
		{ id: 'clear', enabled: pixels },
		{ id: 'crop', enabled: !region.inverted, separatorBefore: true },
	];
};

const ARRANGEMENTS: readonly SelectionActionId[] = [
	'bringToFront',
	'bringForward',
	'sendBackward',
	'sendToBack',
];

const elementEntries = (facts: SelectionFacts): readonly Entry[] => {
	const changeable = editable(facts.layer);
	return [
		{ id: 'deselect', enabled: true },
		{ id: 'selectInverse', enabled: true },
		{
			id: 'arrange',
			enabled: changeable,
			separatorBefore: true,
			submenu: ARRANGEMENTS.map((id) => ({ id, enabled: changeable })),
		},
		{ id: 'duplicateElements', enabled: changeable },
		{ id: 'layerViaCopy', enabled: changeable, separatorBefore: true },
		{ id: 'layerViaCut', enabled: changeable },
		{ id: 'delete', enabled: changeable, separatorBefore: true },
	];
};

const nothingEntries = (facts: SelectionFacts): readonly Entry[] => [
	{ id: 'selectAll', enabled: true },
	{ id: 'undo', enabled: facts.canUndo, separatorBefore: true },
	{ id: 'redo', enabled: facts.canRedo },
	{ id: 'newLayer', enabled: true, separatorBefore: true },
	{ id: 'duplicateLayer', enabled: facts.layer !== undefined },
];

const transformEntries: readonly Entry[] = [
	{ id: 'applyTransform', enabled: true },
	{ id: 'cancelTransform', enabled: true },
];

const entriesFor = (facts: SelectionFacts): readonly Entry[] => {
	if (facts.transforming === true) return transformEntries;
	const mode = selectionModeOf(facts);
	if (mode === 'elements') return elementEntries(facts);
	if (mode === 'area' && facts.region !== undefined) return areaEntries(facts, facts.region);
	return nothingEntries(facts);
};

const itemOf =
	(run: (action: SelectionActionId) => void, isMac: boolean) =>
	({ id, enabled, separatorBefore, submenu }: Entry): MenuItem => ({
		id,
		label: t(`selection.actions.${id}`),
		onSelect: () => run(id),
		disabled: !enabled,
		shortcut: shortcutFor(KEYS[id], isMac),
		separatorBefore: separatorBefore === true,
		...(submenu === undefined ? {} : { submenu: submenu.map(itemOf(run, isMac)) }),
	});

/**
 * The actions for what is selected, as menu items: `run` is told the id of
 * the one chosen. The same list for the context menu and the selection bar.
 */
export const selectionActions = (
	facts: SelectionFacts,
	run: (action: SelectionActionId) => void,
	isMac: boolean
): readonly MenuItem[] => entriesFor(facts).map(itemOf(run, isMac));

/**
 * The list as a component holds it: made again only when what it is made of
 * changes, and a hook, so that `run` may reach the viewport through a ref,
 * which it reads only when an item is chosen.
 */
export const useSelectionActions = (
	facts: SelectionFacts,
	run: (action: SelectionActionId) => void,
	isMac: boolean
): readonly MenuItem[] => useMemo(() => selectionActions(facts, run, isMac), [facts, run, isMac]);
