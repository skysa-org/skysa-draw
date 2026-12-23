import { parseColor, type Rgba } from '../../../lib/color.js';
import { areaModeOf } from '../../keys.js';
import { colorDistance } from '../raster/pixels.js';
import { onRelease } from '../raster/wand.js';
import type { ToolBehavior } from '../types.js';
import { activeLayerElement, guardLayer, layerSpace } from './guard.js';
import { elementsOf, paintedColor, topmostAt } from './hit.js';
import type { Measure } from './measure.js';
import { combineElements, showSelection } from './region.js';

type Paint = Readonly<{ by: 'fill' | 'stroke'; color: Rgba }>;

const DEFAULTS = { fill: '#000000', stroke: 'none' } as const;

const colorOf = (
	element: Element,
	property: 'fill' | 'stroke',
	root: Element
): Rgba | undefined => {
	const color = parseColor(paintedColor(element, property, root, DEFAULTS[property]));
	return color?.[3] === 0 ? undefined : color;
};

const paintOf = (element: Element, root: Element): Paint | undefined => {
	if (element.localName === 'image') return undefined;
	const fill = element.localName === 'line' ? undefined : colorOf(element, 'fill', root);
	if (fill !== undefined) return { by: 'fill', color: fill };
	const stroke = colorOf(element, 'stroke', root);
	return stroke === undefined ? undefined : { by: 'stroke', color: stroke };
};

const matches = (a: Paint | undefined, b: Paint, tolerance: number): boolean =>
	a !== undefined && a.by === b.by && colorDistance(a.color, b.color) <= tolerance;

const foundFrom = (
	elements: readonly Element[],
	hit: Element,
	root: Element,
	tolerance: number
): readonly Element[] => {
	const paint = paintOf(hit, root);
	return paint === undefined
		? [hit]
		: elements.filter((element) => matches(paintOf(element, root), paint, tolerance));
};

export const createWand = (measure: Measure): ToolBehavior =>
	onRelease((context, sample) => {
		if (guardLayer(context) === undefined) return;
		const layer = activeLayerElement(context);
		if (layer === undefined) return;
		context.region.set(undefined);
		const elements = elementsOf(layer);
		const point = { x: sample.x, y: sample.y };
		const hit = topmostAt(elements, point, measure, 0, layerSpace(layer).outOf);
		const tolerance = Math.max(0, context.options.tolerance);
		const found =
			hit === undefined
				? undefined
				: foundFrom(elements, hit, context.document.root, tolerance);
		const mode = areaModeOf(sample, context.options.areaMode);
		const next = combineElements(elements, context.selection.elements, found, mode);
		context.selection.set(next);
		showSelection(context, next, false);
	});
