import { clipBaseOf } from '../../document/clip.js';
import type { LayerInfo } from '../../document/model.js';
import { coverageAt } from '../raster/probe.js';
import type { PointerSample, Tool, ToolContext } from '../types.js';
import type { Measure } from '../vector/measure.js';
import { elementAt, onSelectionHandle } from '../vector/select.js';
import { movesWith } from './layersMove.js';

const SEEN = 0.5;

const groupPick = (layers: readonly LayerInfo[], found: LayerInfo): LayerInfo => {
	const byId = new Map(layers.map((layer) => [layer.id, layer]));
	const groupsOf = (layer: LayerInfo): readonly LayerInfo[] => {
		const parent = layer.parentId === undefined ? undefined : byId.get(layer.parentId);
		return parent === undefined ? [] : [parent, ...groupsOf(parent)];
	};
	const holdsLocked = (group: LayerInfo): boolean =>
		layers.some(
			(each) => each.locked && groupsOf(each).some((around) => around.id === group.id)
		);
	const groups = groupsOf(found);
	const blocked = groups.findIndex(holdsLocked);
	const free = blocked === -1 ? groups : groups.slice(0, blocked);
	return free.at(-1) ?? found;
};

/**
 * The layer a press with the move tool acts on, where Auto-Select picks one:
 * on with no Ctrl or ⌘, or off with one; a group in Group mode. `measure` is
 * the select tool's.
 */
export const autoSelect =
	(measure: Measure): NonNullable<Tool['pick']> =>
	(context: ToolContext, sample: PointerSample): LayerInfo | undefined => {
		const point = { x: sample.x, y: sample.y };
		if (context.options.autoSelect === sample.primaryKey) return undefined;
		const several = (context.layers?.length ?? 0) > 1;
		if (!several && onSelectionHandle(measure, context, point)) return undefined;
		const { document } = context;
		const { layers } = document.snapshot();
		const byId = new Map(layers.map((layer) => [layer.id, layer]));

		const parentOf = (layer: LayerInfo): LayerInfo | undefined =>
			layer.parentId === undefined ? undefined : byId.get(layer.parentId);

		const ownPaint = (layer: LayerInfo): number => {
			if (layer.kind === 'raster') return coverageAt(document, layer.id, point.x, point.y);
			const element = document.layer(layer.id);
			return element !== undefined &&
				elementAt(measure, element, point, context.viewport.scale) !== undefined
				? 1
				: 0;
		};

		const clipOf = (layer: LayerInfo): number => {
			if (layer.clipped !== true) return 1;
			const element = document.layer(layer.id);
			const base = element === undefined ? undefined : clipBaseOf(document.root, element);
			const below = byId.get(base?.getAttribute('id') ?? '');
			return below === undefined ? 0 : paintOf(below);
		};

		const paintOf = (layer: LayerInfo): number => {
			if (layer.hidden) return 0;
			const own =
				layer.kind === 'group'
					? Math.max(
							0,
							...layers.filter((each) => each.parentId === layer.id).map(paintOf)
						)
					: ownPaint(layer);
			return own === 0 ? 0 : own * layer.opacity * clipOf(layer);
		};

		const opacityAbove = (layer: LayerInfo): number => {
			const parent = parentOf(layer);
			if (parent === undefined) return 1;
			return parent.hidden ? 0 : parent.opacity * opacityAbove(parent);
		};

		const isLocked = (layer: LayerInfo): boolean => {
			const parent = parentOf(layer);
			return layer.locked || (parent !== undefined && isLocked(parent));
		};

		const clipsAbove = (layer: LayerInfo): number => {
			const parent = parentOf(layer);
			return parent === undefined ? 1 : clipOf(parent) * clipsAbove(parent);
		};

		const seen = (layer: LayerInfo): number => {
			const above = opacityAbove(layer);
			if (layer.opacity * above <= SEEN) return 0;
			const paint = paintOf(layer) * above;
			return paint <= SEEN ? paint : paint * clipsAbove(layer);
		};

		const found = [...layers]
			.reverse()
			.find(
				(layer) =>
					layer.kind !== 'group' &&
					!layer.hidden &&
					!isLocked(layer) &&
					seen(layer) > SEEN
			);
		if (found === undefined || context.options.autoSelectMode === 'layer') return found;
		return several && movesWith(layers, context.layers ?? [], found.id)
			? found
			: groupPick(layers, found);
	};
