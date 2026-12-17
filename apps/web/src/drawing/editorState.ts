import { isNone, toHex } from '../components/ui/color.js';
import type { LayerInfo } from './document/model.js';
import type { LayerSelection } from './layerSelection.js';
import { SELECTION_TOOLS } from './selectionActions.js';
import {
	DEFAULT_TOOL_OPTIONS,
	type ToolId,
	type ToolOptionKey,
	type ToolOptions,
} from './tools/types.js';

/** What opens over the canvas: a sheet on compact, a drawer elsewhere. */
export type PanelId = 'layers' | 'color';

/** The two colors every tool draws with: `options.fill` and `options.stroke`. */
export type ColorSlot = 'fill' | 'stroke';

export type EditorState = Readonly<{
	toolId: ToolId;
	options: ToolOptions;
	/** The layer the tools act on; resolved against the document by `activeLayerIn`. */
	activeLayerId: string | undefined;
	/**
	 * Every layer chosen in the layers panel, the active one among them, top
	 * first; resolved against the document by `selectedLayersIn`.
	 */
	selectedLayerIds: readonly string[];
	/** Where a Shift-click's range in the layers panel starts. */
	layerAnchor: string | undefined;
	/**
	 * The groups the layers panel shows collapsed: the editor's, for as long as
	 * the drawing is open, never the file's, so collapsing one changes nothing
	 * in the drawing.
	 */
	collapsedGroupIds: readonly string[];
	/**
	 * The vector layers the layers panel shows expanded, a row for each of
	 * their items under them: the editor's, as `collapsedGroupIds` is, and the
	 * other way round, since a vector layer starts collapsed where a group
	 * starts open, so that a layer of 300 strokes does not flood the panel.
	 */
	expandedLayerIds: readonly string[];
	panel: PanelId | undefined;
	/** The expanded window's dock, as the layers button left it; until then it follows the window. */
	dockOpen: boolean | undefined;
	libraryOpen: boolean;
	/**
	 * A line for the user, already in their words; cleared after a moment. A
	 * new object for every notice, the same words again included, so the
	 * moment starts again.
	 */
	notice: Readonly<{ message: string }> | undefined;
	/** The colors picked most recently, newest first, as `#rrggbb` where they have one. */
	recentColors: readonly string[];
}>;

/** How many colors the swatches remember. */
export const RECENT_COLORS_MAX = 10;

const SIZE_STEP = 1.25;
/** The range of a brush's size, in user units, for the keys and the slider alike. */
export const SIZE_MIN = 1;
export const SIZE_MAX = 200;

type SetOption = {
	[K in ToolOptionKey]: Readonly<{ type: 'setOption'; key: K; value: ToolOptions[K] }>;
}[ToolOptionKey];

export type EditorAction =
	| Readonly<{ type: 'setTool'; toolId: ToolId }>
	| SetOption
	| Readonly<{ type: 'setOptions'; change: Partial<ToolOptions> }>
	| Readonly<{ type: 'setColor'; which: ColorSlot; value: string }>
	| Readonly<{ type: 'swapColors' }>
	| Readonly<{ type: 'resetColors' }>
	| Readonly<{ type: 'toggleSnap' }>
	| Readonly<{ type: 'setActiveLayer'; id: string | undefined }>
	| Readonly<{ type: 'selectLayers'; selection: LayerSelection }>
	| Readonly<{ type: 'setCollapsedGroups'; ids: readonly string[] }>
	| Readonly<{ type: 'setExpandedLayers'; ids: readonly string[] }>
	| Readonly<{ type: 'selectInLayer'; id: string }>
	| Readonly<{ type: 'togglePanel'; panel: PanelId }>
	| Readonly<{ type: 'closePanel' }>
	| Readonly<{ type: 'setDockOpen'; open: boolean }>
	| Readonly<{ type: 'setLibraryOpen'; open: boolean }>
	| Readonly<{ type: 'notify'; message: string }>
	| Readonly<{ type: 'clearNotice' }>
	| Readonly<{ type: 'adjustSize'; steps: number }>;

export const initialEditorState: EditorState = {
	toolId: 'select',
	options: DEFAULT_TOOL_OPTIONS,
	activeLayerId: undefined,
	selectedLayerIds: [],
	layerAnchor: undefined,
	collapsedGroupIds: [],
	expandedLayerIds: [],
	panel: undefined,
	dockOpen: undefined,
	libraryOpen: false,
	notice: undefined,
	recentColors: [],
};

/**
 * The action that sets one option, for a caller that holds the key as a type
 * parameter — the options strip's `onChange` — where TypeScript cannot pick the
 * union's member itself. The signature pairs the key with its value's type,
 * so the assertion only says what the parameters already did.
 */
export const setOption = <K extends ToolOptionKey>(key: K, value: ToolOptions[K]): EditorAction =>
	({ type: 'setOption', key, value }) as SetOption;

const withOption = <K extends ToolOptionKey>(
	options: ToolOptions,
	key: K,
	value: ToolOptions[K]
): ToolOptions => ({ ...options, [key]: value });

const remembered = (recent: readonly string[], color: string): readonly string[] => {
	if (isNone(color)) return recent;
	const swatch = toHex(color) ?? color;
	return [swatch, ...recent.filter((each) => each !== swatch)].slice(0, RECENT_COLORS_MAX);
};

/**
 * A size scaled by `SIZE_STEP` per step and kept whole, so the slider's number
 * stays readable; a step that rounding would swallow moves by one instead, so
 * a small brush still grows and shrinks.
 */
export const steppedSize = (size: number, steps: number): number => {
	const rounded = Math.round(size * SIZE_STEP ** steps);
	const moved = rounded === size ? size + Math.sign(steps) : rounded;
	return Math.min(SIZE_MAX, Math.max(SIZE_MIN, moved));
};

/**
 * The layer the tools act on: the one chosen, while the document still has it,
 * else the topmost layer that can be drawn on (a group cannot), else the
 * topmost there is. Derived on every render rather than fixed up by an
 * effect, so a layer deleted under the choice falls back at once.
 */
export const activeLayerIn = (
	layers: readonly LayerInfo[],
	wanted: string | undefined
): string | undefined => {
	if (wanted !== undefined && layers.some((layer) => layer.id === wanted)) return wanted;
	const fromTop = [...layers].reverse();
	return (fromTop.find((layer) => layer.kind !== 'group') ?? fromTop[0])?.id;
};

/**
 * The layers chosen, as far as the document still has them, top first, the
 * active one always among them: a layer deleted under the choice drops out,
 * and where the active one fell back (`activeLayerIn`) to one not chosen, the
 * choice is that one alone.
 */
export const selectedLayersIn = (
	layers: readonly LayerInfo[],
	wanted: readonly string[],
	active: string | undefined
): readonly string[] => {
	if (active === undefined) return [];
	const there = new Set(layers.map((layer) => layer.id));
	const kept = wanted.filter((id) => there.has(id));
	return kept.includes(active) ? kept : [active];
};

type LayerAction = Extract<
	EditorAction,
	Readonly<{
		type:
			| 'setActiveLayer'
			| 'selectLayers'
			| 'setCollapsedGroups'
			| 'setExpandedLayers'
			| 'selectInLayer';
	}>
>;

const LAYER_ACTIONS: ReadonlySet<EditorAction['type']> = new Set([
	'setActiveLayer',
	'selectLayers',
	'setCollapsedGroups',
	'setExpandedLayers',
	'selectInLayer',
]);

const activeAlone = (state: EditorState, id: string | undefined): EditorState => ({
	...state,
	activeLayerId: id,
	selectedLayerIds: id === undefined ? [] : [id],
	layerAnchor: id,
});

const isLayerAction = (action: EditorAction): action is LayerAction =>
	LAYER_ACTIONS.has(action.type);

const withLayers = (state: EditorState, action: LayerAction): EditorState => {
	switch (action.type) {
		case 'setActiveLayer':
			return activeAlone(state, action.id);
		case 'selectLayers':
			return {
				...state,
				activeLayerId: action.selection.active,
				selectedLayerIds: action.selection.selected,
				layerAnchor: action.selection.anchor,
			};
		case 'setCollapsedGroups':
			return { ...state, collapsedGroupIds: action.ids };
		case 'setExpandedLayers':
			return { ...state, expandedLayerIds: action.ids };
		case 'selectInLayer':
			return {
				...activeAlone(state, action.id),
				toolId: SELECTION_TOOLS.has(state.toolId) ? state.toolId : 'select',
			};
	}
};

export const editorReducer = (state: EditorState, action: EditorAction): EditorState => {
	if (isLayerAction(action)) return withLayers(state, action);
	switch (action.type) {
		case 'setTool':
			return { ...state, toolId: action.toolId };
		case 'setOption':
			return {
				...state,
				options: withOption(state.options, action.key, action.value),
				recentColors:
					action.key === 'fill' || action.key === 'stroke'
						? remembered(state.recentColors, action.value)
						: state.recentColors,
			};
		case 'setOptions':
			return { ...state, options: { ...state.options, ...action.change } };
		case 'setColor':
			return {
				...state,
				options: withOption(state.options, action.which, action.value),
				recentColors: remembered(state.recentColors, action.value),
			};
		case 'swapColors':
			return {
				...state,
				options: {
					...state.options,
					fill: state.options.stroke,
					stroke: state.options.fill,
				},
			};
		case 'resetColors':
			return {
				...state,
				options: {
					...state.options,
					fill: DEFAULT_TOOL_OPTIONS.fill,
					stroke: DEFAULT_TOOL_OPTIONS.stroke,
				},
			};
		case 'toggleSnap':
			return { ...state, options: withOption(state.options, 'snap', !state.options.snap) };
		case 'togglePanel':
			return { ...state, panel: state.panel === action.panel ? undefined : action.panel };
		case 'closePanel':
			return { ...state, panel: undefined };
		case 'setDockOpen':
			return { ...state, dockOpen: action.open };
		case 'setLibraryOpen':
			return { ...state, libraryOpen: action.open };
		case 'notify':
			return { ...state, notice: { message: action.message } };
		case 'clearNotice':
			return { ...state, notice: undefined };
		case 'adjustSize':
			return {
				...state,
				options: withOption(
					state.options,
					'size',
					steppedSize(state.options.size, action.steps)
				),
			};
	}
};
