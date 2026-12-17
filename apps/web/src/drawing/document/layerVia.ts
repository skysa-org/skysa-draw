import { DRAWING_NAMESPACE, LAYER_ATTRIBUTES } from '@skysa/draw-core';

import { elementsAtPositions, elementsOf } from '../tools/vector/hit.js';
import {
	attributeCommand,
	compound,
	copyOf,
	editLayer,
	placeCopy,
	withLayerId,
} from './commands.js';
import { spaceBefore } from './dom.js';
import { freeLayerId, writeLayerKind } from './layers.js';
import type { Command } from './model.js';
import { INKSCAPE_NAMESPACE } from './namespaces.js';

export type LayerVia = 'copy' | 'cut';

const LABELS: Readonly<Record<LayerVia, string>> = {
	copy: 'selection.history.layerViaCopy',
	cut: 'selection.history.layerViaCut',
};

const removeWithSpace = (element: Element): void => {
	spaceBefore(element)?.remove();
	element.remove();
};

const within = (moved: readonly Element[], element: Element): boolean =>
	moved.some((each) => each.contains(element));

const extracted = (
	root: SVGSVGElement,
	original: Element,
	id: string,
	positions: readonly number[],
	how: LayerVia
): Element => {
	const copy = copyOf(
		root,
		original,
		id,
		how === 'cut'
			? (element, made) => within(elementsAtPositions(made, positions), element)
			: undefined
	);
	const moved = elementsAtPositions(copy, positions);
	elementsOf(copy)
		.filter((element) => !moved.includes(element))
		.forEach(removeWithSpace);
	copy.removeAttributeNS(DRAWING_NAMESPACE, LAYER_ATTRIBUTES.name);
	copy.removeAttributeNS(INKSCAPE_NAMESPACE, 'label');
	return copy;
};

/**
 * The elements at `positions` among the vector layer `layerId`'s own, copied
 * or cut into a new vector layer directly above it. The new layer says it is
 * vector, so a copy left holding one `<image>` is not then read as raster.
 * Nothing for no positions: the caller has a selection to give.
 */
export const layerViaElements = (
	root: SVGSVGElement,
	layerId: string,
	positions: readonly number[],
	how: LayerVia
): Command & Readonly<{ id: string }> => {
	const id = freeLayerId(root);
	const label = LABELS[how];
	const parts: readonly Command[] = [
		placeCopy(layerId, label, (live, original) =>
			extracted(live, original, id, positions, how)
		),
		attributeCommand(id, label, (live, layer) => writeLayerKind(live, layer, 'vector')),
		...(how === 'cut'
			? [
					editLayer(layerId, label, (layer) => {
						elementsAtPositions(layer, positions).forEach(removeWithSpace);
					}),
				]
			: []),
	];
	return withLayerId(id, compound(label, parts));
};
