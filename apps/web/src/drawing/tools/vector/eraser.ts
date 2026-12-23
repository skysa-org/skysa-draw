import { cell } from '@skysa/storage';

import { editLayer } from '../../document/commands.js';
import type { Mat } from '../../geometry.js';
import { withBrushOutline } from '../common/brushOutline.js';
import type { PointerSample, ToolBehavior } from '../types.js';
import { activeLayerElement, guardLayer, layerSpace, targetLayer } from './guard.js';
import { elementsAt, elementsAtPositions, elementsOf, positionsIn } from './hit.js';
import type { Measure } from './measure.js';

type Stroke = Readonly<{
	layer: Element;
	outOf: Mat;
	reach: number;
	hits: Set<Element>;
}>;

export const createEraser = (measure: Measure): ToolBehavior => {
	const stroke = cell<Stroke | undefined>(undefined);

	const forget = (): void => {
		stroke.current = undefined;
	};

	const collect = (sample: PointerSample): void => {
		const current = stroke.current;
		if (current === undefined) return;
		const point = { x: sample.x, y: sample.y };
		elementsAt(elementsOf(current.layer), point, measure, current.reach, current.outOf).forEach(
			(element) => current.hits.add(element)
		);
	};

	return withBrushOutline({
		begin: (context, sample) => {
			forget();
			if (guardLayer(context) === undefined) return;
			const layer = activeLayerElement(context);
			if (layer === undefined) return;
			const { outOf } = layerSpace(layer);
			stroke.current = { layer, outOf, reach: context.options.size / 2, hits: new Set() };
			collect(sample);
		},

		move: (_context, sample) => {
			collect(sample);
		},

		end: (context, sample) => {
			collect(sample);
			const current = stroke.current;
			forget();
			if (current === undefined || current.hits.size === 0) return;
			const positions = positionsIn(current.layer, [...current.hits]);
			const layer = targetLayer(context);
			if (layer === undefined) return;
			context.document.execute(
				editLayer(layer.id, 'tools.eraser', (g: Element) => {
					elementsAtPositions(g, positions).forEach((element) => element.remove());
				})
			);
		},

		cancel: forget,
	});
};
