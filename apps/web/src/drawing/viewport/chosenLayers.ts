import { outermostLayers } from '../document/arrange.js';
import type { LayerInfo } from '../document/model.js';
import { movesWith, nudgeLayers } from '../tools/common/layersMove.js';
import { nudgeArea } from '../tools/raster/index.js';
import type { ToolContext } from '../tools/types.js';
import { nudgeElements } from '../tools/vector/nudge.js';

/** The outermost of the layers chosen, in paint order; none where none were given. */
export const chosenLayersIn = (
	root: Element,
	ids: readonly string[] | undefined
): readonly string[] => (ids === undefined || ids.length === 0 ? [] : outermostLayers(root, ids));

/**
 * Whether Auto-select's pick under a press keeps the choice: several layers
 * are chosen, and the one picked is among them or inside a group that is.
 */
export const keepsChoice = (
	layers: readonly LayerInfo[],
	chosen: readonly string[],
	picked: LayerInfo | undefined
): boolean => chosen.length > 1 && picked !== undefined && movesWith(layers, chosen, picked.id);

const nudgeAlone = (context: ToolContext, dx: number, dy: number, busy: boolean): boolean => {
	if (context.layer === undefined) return false;
	if (busy) return true;
	return nudgeElements(context, dx, dy) || nudgeLayers(context, dx, dy);
};

/**
 * The arrows' nudge with the move tool, by `by` (`nudgeFor`), as a drag would
 * move the same: the chosen layers whole where there are several, and a
 * group active alone whole; otherwise the area's pixels on a raster layer
 * where an area reaches them or they are afloat, the elements selected on a
 * vector layer, and with none of those the active layer whole. `busy` is a
 * stroke under way in the viewport. Whether it was theirs to do.
 */
export const nudgeWith = (
	context: ToolContext,
	[dx, dy]: readonly [number, number],
	busy: boolean
): boolean => {
	if ((context.layers?.length ?? 0) > 1 || context.layer?.kind === 'group') {
		return nudgeLayers(context, dx, dy);
	}
	return nudgeArea(context, dx, dy) || nudgeAlone(context, dx, dy, busy);
};
