import type { AlignTo, ToolContext } from '../types.js';
import { arrangeElements } from '../vector/alignElements.js';
import type { Measure } from '../vector/measure.js';
import { arrangeLayers, type Arrangement, type LayerExtent } from './align.js';
import { movedIds } from './layersMove.js';

const arrangesElements = (context: ToolContext): boolean =>
	context.selection.elements.length > 0 &&
	context.layer?.kind === 'vector' &&
	movedIds(context).length <= 1;

/** The press done: to the elements selected, measured by `measure`, or to the layers, by `extent`. */
export const arrange = (
	context: ToolContext,
	arrangement: Arrangement,
	alignTo: AlignTo,
	readers: Readonly<{ extent: LayerExtent; measure: Measure }>
): Promise<boolean> =>
	arrangesElements(context)
		? Promise.resolve(arrangeElements(context, arrangement, alignTo, readers.measure))
		: arrangeLayers(context, arrangement, alignTo, readers.extent);

/**
 * How many things a press arranges, for the options strip to offer what
 * applies (`arrangementsFor`): the elements selected, where those are what it
 * arranges, else the layers it moves (`arrangedIds`).
 */
export const arrangedCount = (layerIds: readonly string[], elements: number): number =>
	layerIds.length <= 1 && elements > 0 ? elements : layerIds.length;
