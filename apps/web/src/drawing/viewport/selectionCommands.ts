import { useApply } from '../../components/ui/Applying.js';
import { t } from '../../i18n/t.js';
import { addLayer, duplicateLayer } from '../document/commands.js';
import { type CanvasBox, canvasBoxOf, cropCanvas } from '../document/crop.js';
import {
	arrangeElements,
	canArrange,
	duplicateElements,
	type ElementArrangement,
	type PlacingCommand,
} from '../document/elements.js';
import type { LayerVia } from '../document/layerVia.js';
import type { EditorDocument, LayerInfo } from '../document/model.js';
import { boxCenter, intersectBoxes, type Point } from '../geometry.js';
import { type SelectionActionId, selectionModeOf } from '../selectionActions.js';
import { areaPolygons, boundsOf, rectPath } from '../tools/raster/area.js';
import { canFillArea, fillAreaWith, type FillSpec } from '../tools/raster/areaFill.js';
import type { AreaModify } from '../tools/raster/areaOps.js';
import { clearArea, fillArea, layerViaArea } from '../tools/raster/index.js';
import type { ToolContext, ToolId } from '../tools/types.js';
import { activeLayerElement, guardLayer, targetLayer } from '../tools/vector/guard.js';
import { elementsAtPositions, elementsOf, positionsIn } from '../tools/vector/hit.js';
import { deleteSelection } from '../tools/vector/index.js';
import {
	hideSelection,
	layerViaSelection,
	selectedBox,
	selectEveryElement,
	selectOtherElements,
	showSelection,
} from '../tools/vector/region.js';
import { NO_SELECTION } from './context.js';
import type { ViewportSelection } from './selectionState.js';

export type SelectionCommandDeps = Readonly<{
	document: EditorDocument;
	layer: LayerInfo | undefined;
	/** The canvas in the drawing's user units: what select all selects. */
	canvas: CanvasBox;
	toolId: ToolId;
	/**
	 * Whether the move tool is in hand with several layers chosen, which a
	 * press moves whole: select all and select inverse then outline the
	 * elements, with no box whose handles a press would not use.
	 */
	together?: boolean;
	selection: ViewportSelection;
	/** Whether a stroke is under way: nothing that changes the drawing is done during one. */
	busy: () => boolean;
	context: () => ToolContext | undefined;
	overlay: () => SVGSVGElement | null;
	notify: (message: string) => void;
	/** A layer was made that the user now works on. */
	activate: (id: string) => void;
	/**
	 * Fill… was asked for, on a layer the fill may change: the frame's dialog
	 * opens. None where the viewport has no frame to ask, and Fill… does
	 * nothing then.
	 */
	fill?: () => void;
	/**
	 * Modify… was asked for: the frame's dialog opens, which expands,
	 * contracts, smooths, borders or feathers the area
	 * (`tools/raster/areaOps.ts`), at `way` where one was asked for: Shift F6
	 * asks for Feather. None where the viewport has no frame to ask, and
	 * Modify… does nothing.
	 */
	modify?: (way?: AreaModify) => void;
	/**
	 * Transform selection, the viewport's: `start` puts a box and handles on
	 * the area's outline, `apply` keeps what they did, `cancel` puts the
	 * outline back. Each says whether it did anything.
	 */
	transform: Readonly<{
		start: () => boolean;
		apply: () => boolean;
		cancel: () => boolean;
	}>;
}>;

export type SelectionCommands = Readonly<{
	run: (action: SelectionActionId) => boolean;
	/** The area filled as Fill…'s dialog says, on the active raster layer: whether it was the area's to do. */
	fillWith: (spec: FillSpec) => boolean;
	/** The middle of what is selected, in user units, for a menu the keyboard opens; none for nothing, or an inverted area. */
	center: () => Point | undefined;
}>;

type PixelAction = 'fillDialog' | 'fill' | 'fillWithStroke' | 'layerViaCopy' | 'layerViaCut';

const ACTION_NAMES: Readonly<Record<LayerVia, 'layerViaCopy' | 'layerViaCut'>> = {
	copy: 'layerViaCopy',
	cut: 'layerViaCut',
};

/**
 * A hook for the frame's indicator alone, and otherwise so that what it is
 * given may reach the viewport's refs: nothing here reads one while
 * rendering, only when an action runs.
 */
export const useSelectionCommands = (deps: SelectionCommandDeps): SelectionCommands => {
	const { document, layer, selection, notify } = deps;
	const apply = useApply();
	const handles = deps.toolId === 'select' && deps.together !== true;
	const mode = () =>
		selectionModeOf({
			region: selection.region.get(),
			elements: selection.elements.get().length,
			layer,
			canUndo: false,
			canRedo: false,
		});

	const onPixels = (act: () => unknown, words: string): true => {
		void apply(() => {
			act();
			return document.settle();
		}, words);
		return true;
	};

	const rasterOnly = (action: PixelAction): true => {
		notify(t('selection.rasterOnly', { action: t(`selection.actions.${action}`) }));
		return true;
	};

	const deselect = (): boolean => {
		selection.region.set(undefined);
		selection.elements.set(NO_SELECTION);
		const overlay = deps.overlay();
		if (overlay !== null) hideSelection(overlay);
		return true;
	};

	const selectAll = (): boolean => {
		const context = deps.context();
		if (layer?.kind === 'vector' && context !== undefined) {
			selectEveryElement(context, handles);
			return true;
		}
		const whole = rectPath(deps.canvas);
		selection.region.set(
			whole === undefined ? undefined : { path: whole, inverted: false, feather: 0 }
		);
		return true;
	};

	const selectInverse = (): boolean => {
		if (mode() === 'elements') {
			const context = deps.context();
			return context !== undefined && selectOtherElements(context, handles);
		}
		const region = selection.region.get();
		if (region === undefined) return false;
		selection.region.set(
			region.inverted && region.path === ''
				? undefined
				: { ...region, inverted: !region.inverted }
		);
		return true;
	};

	const modify = (way?: AreaModify): boolean => {
		if (selection.region.get() === undefined || deps.busy() || deps.modify === undefined) {
			return false;
		}
		deps.modify(way);
		return true;
	};

	const layerViaPixels = (context: ToolContext, how: LayerVia): boolean => {
		if (context.layer?.kind !== 'raster') return rasterOnly(ACTION_NAMES[how]);
		void apply(
			() => layerViaArea(context, how),
			t(`selection.working.${ACTION_NAMES[how]}`)
		).then(
			(made) => {
				if (made === undefined) return;
				selection.region.set(undefined);
				deps.activate(made);
			},
			() => undefined
		);
		return true;
	};

	const layerVia = (how: LayerVia): boolean => {
		const current = mode();
		if (current === 'nothing' || deps.busy()) return false;
		const context = deps.context();
		if (context === undefined) return false;
		if (current === 'area') return layerViaPixels(context, how);
		const made = layerViaSelection(context, how);
		if (made !== undefined) deps.activate(made);
		return true;
	};

	const onAreaPixels = (action: PixelAction, act: (context: ToolContext) => boolean): boolean => {
		if (selection.region.get() === undefined || deps.busy()) return false;
		const context = deps.context();
		if (context === undefined) return false;
		if (layer?.kind !== 'raster') return rasterOnly(action);
		return act(context);
	};

	const fillWith = (spec: FillSpec): boolean =>
		onAreaPixels('fillDialog', (context) =>
			spec.contents === 'contentAware'
				? fillAreaWith(context, spec)
				: onPixels(() => fillAreaWith(context, spec), t('selection.working.fill'))
		);

	const fillDialog = (): boolean =>
		onAreaPixels('fillDialog', (context) => {
			if (deps.fill === undefined) return false;
			if (canFillArea(context)) deps.fill();
			return true;
		});

	const fillWithStroke = (): boolean =>
		onAreaPixels('fillWithStroke', (context) =>
			onPixels(
				() =>
					fillAreaWith(context, {
						contents: 'stroke',
						mode: 'normal',
						opacity: 1,
						preserveTransparency: false,
					}),
				t('selection.working.fill')
			)
		);

	const clear = (): boolean => {
		if (selection.region.get() === undefined || deps.busy()) return false;
		if (layer?.kind !== 'raster') return false;
		const context = deps.context();
		return (
			context !== undefined &&
			onPixels(() => clearArea(context), t('selection.working.clear'))
		);
	};

	const deleteElements = (): boolean => {
		if (selection.elements.get().length === 0 || deps.busy()) return false;
		if (layer?.kind !== 'vector') return false;
		const context = deps.context();
		if (context === undefined) return false;
		deleteSelection(context);
		hideSelection(context.overlay);
		return true;
	};

	const placeSelected = (
		wanted: (count: number, positions: readonly number[]) => boolean,
		place: (layerId: string, positions: readonly number[]) => PlacingCommand
	): boolean => {
		if (selection.elements.get().length === 0 || deps.busy()) return false;
		if (layer?.kind !== 'vector') return false;
		const context = deps.context();
		if (context === undefined) return false;
		if (guardLayer(context) === undefined) return true;
		const before = activeLayerElement(context);
		const positions =
			before === undefined ? [] : positionsIn(before, context.selection.elements);
		if (before === undefined || !wanted(elementsOf(before).length, positions)) return false;
		const target = targetLayer(context);
		if (target === undefined) return false;
		const made = place(target.id, positionsIn(target, context.selection.elements));
		document.execute(made);
		const placed = elementsAtPositions(document.layer(made.layerId), made.positions);
		context.selection.set(placed);
		showSelection(context, placed, handles);
		return true;
	};

	const arrange = (how: ElementArrangement): boolean =>
		placeSelected(
			(count, positions) => canArrange(count, positions, how),
			(layerId, positions) => arrangeElements(layerId, positions, how)
		);

	const duplicateSelected = (): boolean =>
		placeSelected(
			(_count, positions) => positions.length > 0,
			(layerId, positions) => duplicateElements(document.root, layerId, positions)
		);

	const crop = (): boolean => {
		const region = selection.region.get();
		if (region === undefined || region.inverted || deps.busy()) return false;
		const from = canvasBoxOf(document.root, document.size);
		const bounds = boundsOf(areaPolygons(region.path));
		const box = bounds === undefined ? undefined : intersectBoxes(bounds, from);
		if (box === undefined) {
			notify(t('selection.cropOutside'));
			return true;
		}
		document.execute(cropCanvas(box, from));
		return true;
	};

	const newLayer = (): boolean => {
		const made = addLayer(document.root, 'vector', { above: layer?.id });
		document.execute(made);
		deps.activate(made.id);
		return true;
	};

	const duplicate = (): boolean => {
		if (layer === undefined) return false;
		const made = duplicateLayer(document.root, layer.id);
		document.execute(made);
		deps.activate(made.id);
		return true;
	};

	const ACTIONS: Readonly<Record<SelectionActionId, () => boolean>> = {
		deselect,
		selectInverse,
		feather: () => modify('feather'),
		modify: () => modify(),
		transformSelection: () => deps.transform.start(),
		applyTransform: () => deps.transform.apply(),
		cancelTransform: () => deps.transform.cancel(),
		arrange: () => false,
		bringToFront: () => arrange('front'),
		bringForward: () => arrange('forward'),
		sendBackward: () => arrange('backward'),
		sendToBack: () => arrange('back'),
		duplicateElements: duplicateSelected,
		layerViaCopy: () => layerVia('copy'),
		layerViaCut: () => layerVia('cut'),
		fillDialog,
		fill: () =>
			onAreaPixels('fill', (context) =>
				onPixels(() => fillArea(context), t('selection.working.fill'))
			),
		fillWithStroke,
		clear,
		crop,
		delete: () => deleteElements() || clear(),
		selectAll,
		undo: () => {
			document.undo();
			return true;
		},
		redo: () => {
			document.redo();
			return true;
		},
		newLayer,
		duplicateLayer: duplicate,
	};

	const center = (): Point | undefined => {
		if (mode() === 'elements') {
			const context = deps.context();
			const box = context === undefined ? undefined : selectedBox(context);
			return box === undefined ? undefined : boxCenter(box);
		}
		const region = selection.region.get();
		if (region === undefined || region.inverted) return undefined;
		const bounds = boundsOf(areaPolygons(region.path));
		return bounds === undefined ? undefined : boxCenter(bounds);
	};

	return { run: (action) => ACTIONS[action](), fillWith, center };
};
