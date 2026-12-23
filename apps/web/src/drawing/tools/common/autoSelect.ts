import { clipBaseOf } from '../../document/clip.js';
import { layerElementsOf } from '../../document/layers.js';
import type { LayerInfo } from '../../document/model.js';
import type { Point } from '../../geometry.js';
import { coverageAt } from '../raster/probe.js';
import { imageOf } from '../raster/surface.js';
import type { PointerSample, Tool, ToolContext } from '../types.js';
import type { Measure } from '../vector/measure.js';
import { HIT_SLOP_PX, hitsAt, onSelectionHandle } from '../vector/select.js';
import { movesWith } from './layersMove.js';
import { masksIn, SEEN } from './maskAt.js';

type Paint = Readonly<{ shown: number; at: Point; slop: number }>;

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

		const UNPAINTED: Paint = { shown: 0, at: point, slop: 0 };

		const elements = new Map(
			[...layerElementsOf(document.root)]
				.reverse()
				.map((element) => [element.getAttribute('id') ?? '', element])
		);
		const elementOf = (layer: LayerInfo): SVGGraphicsElement | undefined =>
			elements.get(layer.id);

		const { scale } = context.viewport;
		const masks = masksIn(document.root, scale);
		const masksRead = new Map<string, number>();

		const maskOf = (layer: LayerInfo, { at, slop }: Paint): number => {
			const key = `${at.x} ${at.y} ${slop} ${layer.id}`;
			const known = masksRead.get(key);
			if (known !== undefined) return known;
			const element = elementOf(layer);
			const lets =
				element === undefined ? 1 : masks.own(element, at, slop, layer.clipped === true);
			masksRead.set(key, lets);
			return lets;
		};

		const pictureShown = (layer: LayerInfo): Paint => {
			const element = elementOf(layer);
			const alpha =
				element === undefined ? 0 : coverageAt(document, element, point.x, point.y);
			const image =
				element === undefined || layer.loose || alpha <= SEEN
					? undefined
					: imageOf(element);
			const shown = image === undefined ? alpha : alpha * masks.within(image, point, 0);
			return { shown, at: point, slop: 0 };
		};

		const elementShown = (layer: LayerInfo): Paint => {
			const element = elementOf(layer);
			const hits = element === undefined ? [] : hitsAt(measure, element, point, scale, masks);
			return hits.reduceRight<Paint>(
				(most, hit) => {
					const shown = most.shown === 1 ? 0 : hit.shown();
					return shown > most.shown ? { ...most, shown, at: hit.at } : most;
				},
				{ shown: 0, at: point, slop: HIT_SLOP_PX / scale }
			);
		};

		const ownPaint = (layer: LayerInfo): Paint =>
			layer.kind === 'raster' ? pictureShown(layer) : elementShown(layer);

		const clipsRead = new Map<string, number>();
		const clipOf = (layer: LayerInfo): number => {
			if (layer.clipped !== true) return 1;
			const known = clipsRead.get(layer.id);
			if (known !== undefined) return known;
			const lets = baseShown(layer);
			clipsRead.set(layer.id, lets);
			return lets;
		};

		const baseShown = (layer: LayerInfo): number => {
			const element = elementOf(layer);
			const base = element === undefined ? undefined : clipBaseOf(document.root, element);
			const below = byId.get(base?.getAttribute('id') ?? '');
			return below === undefined ? 0 : paintOf(below).shown;
		};

		const groupPaint = (group: LayerInfo): Paint =>
			layers
				.filter((each) => each.parentId === group.id)
				.map(paintOf)
				.reduce((most, each) => (each.shown > most.shown ? each : most), UNPAINTED);

		const paintsRead = new Map<string, Paint>();
		const paintOf = (layer: LayerInfo): Paint => {
			const known = paintsRead.get(layer.id);
			if (known !== undefined) return known;
			const paint = paintHere(layer);
			paintsRead.set(layer.id, paint);
			return paint;
		};

		const paintHere = (layer: LayerInfo): Paint => {
			if (layer.hidden) return UNPAINTED;
			const own = layer.kind === 'group' ? groupPaint(layer) : ownPaint(layer);
			const faint = own.shown * layer.opacity;
			const masked = faint <= SEEN ? faint : faint * maskOf(layer, own);
			return { ...own, shown: masked <= SEEN ? masked : masked * clipOf(layer) };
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

		const clipsAbove = (layer: LayerInfo, paint: Paint): number => {
			const parent = parentOf(layer);
			if (parent === undefined) return 1;
			const lets = maskOf(parent, paint);
			return lets <= SEEN ? lets : lets * clipOf(parent) * clipsAbove(parent, paint);
		};

		const seen = (layer: LayerInfo): number => {
			const above = opacityAbove(layer);
			if (layer.opacity * above <= SEEN) return 0;
			const paint = paintOf(layer);
			const shown = paint.shown * above;
			return shown <= SEEN ? shown : shown * clipsAbove(layer, paint);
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
