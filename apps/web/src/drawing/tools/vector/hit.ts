import { isGraphicsElement } from '@skysa/draw-core';

import {
	type Box,
	boxContains,
	boxesIntersect,
	IDENTITY,
	type Mat,
	multiply,
	parseTransform,
	type Point,
	transformBox,
} from '../../geometry.js';
import type { Measure } from './measure.js';

/**
 * Finding what is under the pointer on a vector layer, by boxes: an element's
 * measured box, placed by its own `transform`, in the layer's user units, or,
 * given the layer's placement (`layerSpace(layer).outOf`), by that too, in
 * the drawing's, where the pointer is. A box is coarser than the shape
 * itself, which is what a user of a select tool expects of a click near a
 * thin line, and what the eraser and the fill need.
 */

/**
 * The elements a layer holds, in paint order: the graphics children of a
 * `<g>`, and a loose layer, which is one graphics element at the root, itself.
 */
export const elementsOf = (layer: Element): readonly Element[] =>
	layer.localName === 'g'
		? [...layer.children].filter((child) => isGraphicsElement(child.localName))
		: [layer];

/**
 * Where each of `elements` that is the layer's own sits among its elements. A
 * command finds them again by these, in the layer it looks up by id, rather
 * than holding them, which an undo that rebuilt the layer, or the wrapping of a
 * loose one, would leave behind (`Command`, docs/ARCHITECTURE.md §7). An
 * element of another layer has no place here, so no command of this layer's
 * changes it.
 */
export const positionsIn = (layer: Element, elements: readonly Element[]): readonly number[] => {
	const own = elementsOf(layer);
	return elements.map((element) => own.indexOf(element)).filter((position) => position >= 0);
};

/** The layer's elements at `positions`, as the layer is now; none for a position it no longer has. */
export const elementsAtPositions = (
	layer: Element | undefined,
	positions: readonly number[]
): readonly Element[] => {
	const own = layer === undefined ? [] : elementsOf(layer);
	return positions.flatMap((position) => own.slice(position, position + 1));
};

/**
 * Where an element is: its measured box after its own `transform`, in the
 * layer's units, and after `outOf` too where it is given, the layer's
 * placement, in the drawing's. The two matrices are boxed as one, so an
 * element upright on the canvas, as what a tool draws on a turned layer is
 * (`newElementSpace`, `guard.ts`), has its own box exactly, where a box of
 * its box in the layer's units would be grown by the turn.
 */
export const placedBox = (measure: Measure, element: Element, outOf: Mat = IDENTITY): Box =>
	transformBox(
		multiply(outOf, parseTransform(element.getAttribute('transform'))),
		measure(element)
	);

/** Every element whose box holds `point`, grown by `slop`, bottom to top: in the units `outOf` places it in. */
export const elementsAt = (
	elements: readonly Element[],
	point: Point,
	measure: Measure,
	slop = 0,
	outOf: Mat = IDENTITY
): readonly Element[] =>
	elements.filter((element) => boxContains(placedBox(measure, element, outOf), point, slop));

/** The topmost element under `point`: the last painted, so the one seen. */
export const topmostAt = (
	elements: readonly Element[],
	point: Point,
	measure: Measure,
	slop = 0,
	outOf: Mat = IDENTITY
): Element | undefined => elementsAt(elements, point, measure, slop, outOf).at(-1);

/** Every element whose box touches `box`: what a marquee takes, in the units `outOf` places it in. */
export const elementsIn = (
	elements: readonly Element[],
	box: Box,
	measure: Measure,
	outOf: Mat = IDENTITY
): readonly Element[] =>
	elements.filter((element) => boxesIntersect(placedBox(measure, element, outOf), box));

/**
 * A property as the element sets it: `style` first, since CSS wins over a
 * presentation attribute, then the attribute, then up the tree as far as
 * `stopAt`, for a property that inherits; none where nothing says.
 */
export const declaredUp = (
	element: Element,
	property: string,
	stopAt: Element
): string | undefined => {
	const styled = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`).exec(
		element.getAttribute('style') ?? ''
	);
	const own = styled?.[1]?.trim() ?? element.getAttribute(property)?.trim();
	if (own !== undefined && own !== '') return own;
	const parent = element.parentElement;
	return element === stopAt || parent === null ? undefined : declaredUp(parent, property, stopAt);
};

/** A paint property as the element has it (`declaredUp`), `fill` and `stroke` inheriting; `fallback` where nothing says. */
export const paintedColor = (
	element: Element,
	property: 'fill' | 'stroke',
	stopAt: Element,
	fallback: string
): string => declaredUp(element, property, stopAt) ?? fallback;

/** `style` without one property, so an attribute set beside it is what shows. */
export const withoutStyleProperty = (style: string, property: string): string =>
	style
		.split(';')
		.map((declaration) => declaration.trim())
		.filter(
			(declaration) =>
				declaration !== '' && !new RegExp(`^${property}\\s*:`, 'i').test(declaration)
		)
		.join('; ');
