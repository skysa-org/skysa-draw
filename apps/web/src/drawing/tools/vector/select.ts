import { cell } from '@skysa/storage';

import { editLayer } from '../../document/commands.js';
import { setTransform } from '../../document/dom.js';
import { transformElements } from '../../document/elements.js';
import {
	type Box,
	boxContains,
	formatTransform,
	type Mat,
	multiply,
	parseTransform,
	type Point,
	rectFrom,
	translate,
	unionBox,
} from '../../geometry.js';
import { layerExtentIn } from '../../viewport/layerExtent.js';
import { pointOf } from '../../viewport/pointer.js';
import type { Offset } from '../common/align.js';
import { type MaskReader, masksIn, SEEN } from '../common/maskAt.js';
import { createDragSnap, type ExtentOf, raiseGuides } from '../common/snap.js';
import type { Handover, PointerSample, ToolBehavior, ToolContext, ToolId } from '../types.js';
import { isDoublePress, near, type Press, pressOf } from './doublePress.js';
import {
	activeLayerElement,
	guardLayer,
	type LayerSpace,
	layerSpace,
	targetLayer,
} from './guard.js';
import { elementsAtPositions, elementsIn, elementsOf, placedBox, positionsIn } from './hit.js';
import type { Measure } from './measure.js';
import { hasNodes, pointsElementAt } from './node.js';
import {
	anchorOf,
	clearSelectionBox,
	drawSelectionBox,
	type Handle,
	handleAt,
	hasSelectionBox,
	hiddenAsSeen,
	resizeMatrix,
	rotateMatrix,
} from './selection.js';
import { CHROME_STYLE, createSvg, setAttributes } from './svg.js';

/** How far off an element's box a press still is on it, in screen pixels. */
export const HIT_SLOP_PX = 4;

type Item = Readonly<{ element: Element; position: number; attribute: string | null; matrix: Mat }>;

type Transforming = Readonly<{ from: Point; items: readonly Item[]; space: LayerSpace }>;

type Drag =
	| Readonly<{ kind: 'marquee'; from: Point; preview: SVGElement }>
	| (Transforming & Readonly<{ kind: 'move' }>)
	| (Transforming & Readonly<{ kind: 'resize'; handle: Handle; anchor: Point }>)
	| (Transforming & Readonly<{ kind: 'rotate'; center: Point }>);

type TransformDrag = Exclude<Drag, { kind: 'marquee' }>;

type Handing = Readonly<{ id: ToolId; handover: Handover }>;

/** An element a press is on. */
export type Hit = Readonly<{
	element: Element;
	/** The press, or the nearest point of the element's box to one just off it. */
	at: Point;
	/** How far its masks and clip paths let it show there, 0 to 1 (`MaskReader`). */
	shown: () => number;
}>;

const nearestIn = (box: Box, point: Point): Point => ({
	x: Math.min(box.x + box.width, Math.max(box.x, point.x)),
	y: Math.min(box.y + box.height, Math.max(box.y, point.y)),
});

/**
 * Every element of `layer` a press at `point`, in the drawing's units, is on,
 * bottom to top: those whose box, grown by `HIT_SLOP_PX` on the screen, holds
 * it. The select tool's own hit, which its Auto-Select reads too
 * (`tools/common/autoSelect.ts`): both take the topmost that shows, so a
 * press that picks a layer by an element is on that element. `scale` is
 * screen pixels per user unit.
 */
export const hitsAt = (
	measure: Measure,
	layer: Element,
	point: Point,
	scale: number,
	masks: MaskReader
): readonly Hit[] => {
	const slop = HIT_SLOP_PX / scale;
	const { outOf } = layerSpace(layer);
	return elementsOf(layer)
		.map((element) => ({ element, box: placedBox(measure, element, outOf) }))
		.filter(({ box }) => boxContains(box, point, slop))
		.map(({ element, box }) => {
			const at = nearestIn(box, point);
			return {
				element,
				at,
				shown: () => (element === layer ? 1 : masks.within(element, at, slop)),
			};
		});
};

const elementAt = (
	measure: Measure,
	context: ToolContext,
	layer: Element,
	point: Point
): Element | undefined => {
	const { scale } = context.viewport;
	const hits = hitsAt(measure, layer, point, scale, masksIn(context.document.root, scale));
	return (hits.findLast((hit) => hit.shown() > SEEN) ?? hits.at(-1))?.element;
};

const itemsOf = (layer: Element, elements: readonly Element[]): readonly Item[] => {
	const own = elementsOf(layer);
	return elements.map((element) => {
		const attribute = element.getAttribute('transform');
		return {
			element,
			position: own.indexOf(element),
			attribute,
			matrix: parseTransform(attribute),
		};
	});
};

const restore = (item: Item): void => setTransform(item.element, item.attribute ?? '');

const activeHidden = (context: ToolContext): boolean =>
	hiddenAsSeen(context.document.snapshot().layers, context.layer?.id);

const selectedOn = (layer: Element, context: ToolContext): readonly Element[] => {
	const own = elementsOf(layer);
	return context.selection.elements.filter((element) => own.includes(element));
};

const deltaOf = (drag: TransformDrag, sample: PointerSample): Mat => {
	const to = pointOf(sample);
	if (drag.kind === 'resize') return resizeMatrix(drag, to, sample.shiftKey);
	if (drag.kind === 'rotate') return rotateMatrix(drag, to, sample.shiftKey);
	return translate(to.x - drag.from.x, to.y - drag.from.y);
};

const selectionBox = (
	measure: Measure,
	elements: readonly Element[],
	space: LayerSpace
): Box | undefined => unionBox(elements.map((element) => placedBox(measure, element, space.outOf)));

/**
 * Whether a press at `point`, in the drawing's units, is on a handle of the
 * box around what is selected on the active layer, where it resizes or rotates
 * that, whatever is under it: Auto-Select picks no layer there
 * (`tools/common/autoSelect.ts`), as Photoshop's transform controls take the
 * press before it.
 */
export const onSelectionHandle = (
	measure: Measure,
	context: ToolContext,
	point: Point
): boolean => {
	const layer = activeLayerElement(context);
	if (layer === undefined || activeHidden(context)) return false;
	const box = selectionBox(measure, selectedOn(layer, context), layerSpace(layer));
	return box !== undefined && handleAt(box, point, context.viewport.scale) !== undefined;
};

const handingOf = (
	context: ToolContext,
	layer: Element,
	hit: Element,
	at: Point
): Handing | undefined => {
	if (hit.localName === 'text') return { id: 'text', handover: { element: hit, at } };
	const element =
		hit.localName === 'g' && hit !== layer ? pointsElementAt(context, layer, at, hit) : hit;
	return element !== undefined && hasNodes(element)
		? { id: 'node', handover: { element, at } }
		: undefined;
};

const besideBoxes = (
	measure: Measure,
	layer: Element,
	elements: readonly Element[],
	space: LayerSpace
): readonly Box[] =>
	elementsOf(layer)
		.filter((element) => !elements.includes(element))
		.map((element) => placedBox(measure, element, space.outOf))
		.filter((box) => box.width > 0 || box.height > 0);

/**
 * An element's own `transform` once `delta`, in the drawing's units, has moved
 * it where `space` places it: into the layer, after the delta, after where the
 * element was in the drawing.
 */
export const movedBy = (delta: Mat, space: LayerSpace, matrix: Mat): string =>
	formatTransform(multiply(space.into, multiply(delta, multiply(space.outOf, matrix))));

/**
 * The select tool, measuring elements by `measure` and, for a move's
 * snapping, the other layers by `extentOf`, by the same `measure` where none
 * is given.
 */
export const createSelect = (
	measure: Measure,
	extentOf: ExtentOf = (document) => layerExtentIn(document, { measure })
): ToolBehavior => {
	const drag = cell<Drag | undefined>(undefined);
	const snap = createDragSnap(extentOf);
	const lastPress = cell<Press | undefined>(undefined);
	const handing = cell<Handing | undefined>(undefined);

	const boxOf = (elements: readonly Element[], space: LayerSpace): Box | undefined =>
		selectionBox(measure, elements, space);

	const dragDelta = (
		context: ToolContext,
		sample: PointerSample,
		current: TransformDrag,
		last: boolean
	): Mat => {
		if (current.kind !== 'move') return deltaOf(current, sample);
		const proposed: Offset = [sample.x - current.from.x, sample.y - current.from.y];
		const [dx, dy] = last
			? snap.end(context, sample, proposed)
			: snap.move(context, sample, proposed);
		return translate(dx, dy);
	};

	const redraw = (context: ToolContext, elements: readonly Element[]): void => {
		drawSelectionBox(
			context.overlay,
			activeHidden(context)
				? undefined
				: boxOf(elements, layerSpace(activeLayerElement(context))),
			context.viewport.scale
		);
	};

	const beginMarquee = (context: ToolContext, sample: PointerSample): void => {
		const from = pointOf(sample);
		const preview = createSvg(context.overlay.ownerDocument, 'rect', {
			x: from.x,
			y: from.y,
			width: 0,
			height: 0,
			style: CHROME_STYLE,
			'fill-opacity': 0.1,
			'stroke-dasharray': '4 4',
			'vector-effect': 'non-scaling-stroke',
			'pointer-events': 'none',
		});
		context.overlay.appendChild(preview);
		drag.current = { kind: 'marquee', from, preview };
	};

	const beginHandle = (
		context: ToolContext,
		handle: Handle,
		box: Box,
		common: Transforming
	): void => {
		drag.current =
			handle === 'rotate'
				? {
						...common,
						kind: 'rotate',
						center: { x: box.x + box.width / 2, y: box.y + box.height / 2 },
					}
				: {
						...common,
						kind: 'resize',
						handle,
						anchor: anchorOf(box, handle, context.viewport.scale),
					};
	};

	const beginOnElement = (
		context: ToolContext,
		sample: PointerSample,
		hit: Element,
		selected: readonly Element[],
		layer: Element
	): void => {
		if (sample.shiftKey) {
			const next = selected.includes(hit)
				? selected.filter((element) => element !== hit)
				: [...selected, hit];
			context.selection.set(next);
			redraw(context, next);
			return;
		}
		const chosen = selected.includes(hit) ? selected : [hit];
		const space = layerSpace(layer);
		context.selection.set(chosen);
		drag.current = {
			kind: 'move',
			from: pointOf(sample),
			items: itemsOf(layer, chosen),
			space,
		};
		snap.beginBox(
			context,
			boxOf(chosen, space),
			layer.id,
			besideBoxes(measure, layer, chosen, space)
		);
		redraw(context, chosen);
	};

	const endMarquee = (
		context: ToolContext,
		sample: PointerSample,
		current: Extract<Drag, { kind: 'marquee' }>
	): void => {
		current.preview.remove();
		const layer = activeLayerElement(context);
		if (layer === undefined) return;
		const found = elementsIn(
			elementsOf(layer),
			rectFrom(current.from, pointOf(sample)),
			measure,
			layerSpace(layer).outOf
		);
		const next = sample.shiftKey
			? [...new Set([...selectedOn(layer, context), ...found])]
			: found;
		context.selection.set(next);
		redraw(context, next);
	};

	const endTransform = (
		context: ToolContext,
		sample: PointerSample,
		current: TransformDrag
	): void => {
		const delta = dragDelta(context, sample, current, true);
		const elements = current.items.map((item) => item.element);
		current.items.forEach(restore);
		const moved = current.items.some(
			(item) => movedBy(delta, current.space, item.matrix) !== formatTransform(item.matrix)
		);
		const layer = moved ? targetLayer(context) : undefined;
		if (layer === undefined) {
			redraw(context, elements);
			return;
		}
		const space = layerSpace(layer);
		const finals = current.items.flatMap(({ position }) =>
			elementsAtPositions(layer, [position]).map((element) => ({
				position,
				value: movedBy(delta, space, parseTransform(element.getAttribute('transform'))),
			}))
		);
		context.document.execute(transformElements(layer.id, 'tools.select', finals));
		const now = elementsAtPositions(
			context.document.layer(layer.id),
			finals.map(({ position }) => position)
		);
		context.selection.set(now);
		redraw(context, now);
	};

	const doublePressed = (
		context: ToolContext,
		sample: PointerSample,
		layer: Element,
		hit: Element | undefined
	): boolean => {
		const press = hit === undefined ? undefined : pressOf(hit, sample);
		const first = lastPress.current;
		lastPress.current = press;
		if (press === undefined || sample.shiftKey || context.useTool === undefined) return false;
		if (!isDoublePress(first, press, context.viewport.scale)) return false;
		const next = handingOf(context, layer, press.element, press.at);
		if (next === undefined) return false;
		lastPress.current = undefined;
		handing.current = next;
		return true;
	};

	const abandon = (context: ToolContext): void => {
		const current = drag.current;
		drag.current = undefined;
		if (current === undefined) return;
		if (current.kind === 'marquee') {
			current.preview.remove();
			return;
		}
		snap.cancel(context);
		current.items.forEach(restore);
		redraw(
			context,
			current.items.map((item) => item.element)
		);
	};

	return {
		begin: (context, sample) => {
			abandon(context);
			handing.current = undefined;
			if (guardLayer(context) === undefined) return;
			const layer = activeLayerElement(context);
			if (layer === undefined) return;
			const space = layerSpace(layer);
			const point = pointOf(sample);
			const hit = elementAt(measure, context, layer, point);
			if (doublePressed(context, sample, layer, hit)) return;
			const selected = selectedOn(layer, context);
			const box = boxOf(selected, space);
			const handle =
				box === undefined ? undefined : handleAt(box, point, context.viewport.scale);
			if (handle !== undefined && box !== undefined) {
				beginHandle(context, handle, box, {
					from: point,
					items: itemsOf(layer, selected),
					space,
				});
				return;
			}
			if (hit !== undefined) {
				beginOnElement(context, sample, hit, selected, layer);
				return;
			}
			if (!sample.shiftKey) {
				context.selection.clear();
				redraw(context, []);
			}
			beginMarquee(context, sample);
		},

		move: (context, sample) => {
			const current = drag.current;
			if (current === undefined) return;
			if (current.kind === 'marquee') {
				setAttributes(current.preview, rectFrom(current.from, pointOf(sample)));
				return;
			}
			const delta = dragDelta(context, sample, current, false);
			current.items.forEach((item) =>
				setTransform(item.element, movedBy(delta, current.space, item.matrix))
			);
			redraw(
				context,
				current.items.map((item) => item.element)
			);
			raiseGuides(context.overlay);
		},

		end: (context, sample) => {
			const handed = handing.current;
			handing.current = undefined;
			if (handed !== undefined) {
				context.useTool?.(handed.id, handed.handover);
				return;
			}
			const first = lastPress.current;
			if (first !== undefined && !near(first, pointOf(sample), context.viewport.scale)) {
				lastPress.current = undefined;
			}
			const current = drag.current;
			if (current === undefined) return;
			drag.current = undefined;
			if (current.kind === 'marquee') {
				endMarquee(context, sample, current);
				return;
			}
			endTransform(context, sample, current);
		},

		cancel: (context) => {
			handing.current = undefined;
			lastPress.current = undefined;
			abandon(context);
		},

		hover: (context) => {
			if (context.selection.elements.length === 0 || hasSelectionBox(context.overlay)) return;
			if (activeHidden(context)) return;
			const layer = activeLayerElement(context);
			if (layer === undefined) return;
			redraw(context, selectedOn(layer, context));
		},
	};
};

/**
 * What Delete does with a selection, for the frame to call
 * (docs/decisions/0004-the-interface.md): the selected elements of the active
 * layer removed by one command, and the selection and its box gone with them.
 * A locked or a hidden layer says so and keeps them.
 */
export const deleteSelection = (context: ToolContext): void => {
	if (context.selection.elements.length === 0) return;
	if (guardLayer(context) === undefined) return;
	const layer = activeLayerElement(context);
	if (layer === undefined) return;
	const positions = positionsIn(layer, context.selection.elements);
	if (positions.length === 0) return;
	const target = targetLayer(context);
	if (target === undefined) return;
	context.document.execute(
		editLayer(target.id, 'tools.select', (g: Element) => {
			elementsAtPositions(g, positions).forEach((element) => element.remove());
		})
	);
	context.selection.clear();
	clearSelectionBox(context.overlay);
};
