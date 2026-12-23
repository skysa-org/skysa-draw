import { t } from '../../../i18n/t.js';
import { outermostLayers } from '../../document/arrange.js';
import { canvasBoxOf } from '../../document/crop.js';
import { layerById } from '../../document/layers.js';
import { type Box, unionBox } from '../../geometry.js';
import { areaPolygons, boundsOf } from '../raster/area.js';
import type { AlignTo, ToolContext } from '../types.js';
import { draggingLayers, mayMove, movedIds, moveLayersBy } from './layersMove.js';

/** Photoshop's six alignments, in its options bar's order. */
export const ALIGN_EDGES = ['left', 'centerX', 'right', 'top', 'centerY', 'bottom'] as const;
export type AlignEdge = (typeof ALIGN_EDGES)[number];

/** Photoshop's distributions, in its menu's order: by an edge or a center, then the even gaps. */
export const DISTRIBUTIONS = [
	'top',
	'centerY',
	'bottom',
	'left',
	'centerX',
	'right',
	'spaceY',
	'spaceX',
] as const;
export type Distribution = (typeof DISTRIBUTIONS)[number];

/** One press of the options bar: an alignment, or a distribution. */
export type Arrangement =
	| Readonly<{ kind: 'align'; edge: AlignEdge }>
	| Readonly<{ kind: 'distribute'; how: Distribution }>;

/** How far one layer moves, in the root's user units. */
export type Offset = readonly [number, number];

/**
 * What a layer paints, measured: the box of it in the root's user units,
 * through its `transform` and its groups'; none for a layer that paints
 * nothing (`viewport/layerExtent.ts`). A promise, since a raster layer's
 * picture is decoded to be measured.
 */
export type LayerExtent = (id: string) => Promise<Box | undefined>;

type Axis = 'x' | 'y';

type Along = Readonly<{ axis: Axis; at: number }>;

const ALONG: Readonly<Record<AlignEdge, Along>> = {
	left: { axis: 'x', at: 0 },
	centerX: { axis: 'x', at: 0.5 },
	right: { axis: 'x', at: 1 },
	top: { axis: 'y', at: 0 },
	centerY: { axis: 'y', at: 0.5 },
	bottom: { axis: 'y', at: 1 },
};

const startOf = (box: Box, axis: Axis): number => (axis === 'x' ? box.x : box.y);

const sizeOf = (box: Box, axis: Axis): number => (axis === 'x' ? box.width : box.height);

const endOf = (box: Box, axis: Axis): number => startOf(box, axis) + sizeOf(box, axis);

const coordOf = (box: Box, { axis, at }: Along): number =>
	startOf(box, axis) + sizeOf(box, axis) * at;

const offsetAlong = (axis: Axis, by: number): Offset => (axis === 'x' ? [by, 0] : [0, by]);

const STILL: Offset = [0, 0];

const fewest = (across: boolean): number => (across ? 2 : 3);

/**
 * Which arrangements apply to `count` layers, the ones the move tool moves
 * (`arrangedIds`), aligned to `alignTo`: an alignment to any one or more,
 * since one alone goes to the area or the canvas; a distribution to three or
 * more between the outermost of them, or to two or more across the canvas.
 */
export const arrangementsFor = (
	count: number,
	alignTo: AlignTo
): Readonly<{ align: boolean; distribute: boolean }> => ({
	align: count > 0,
	distribute: count >= fewest(alignTo === 'canvas'),
});

/**
 * The layers an arrangement moves, as the move tool's drag moves them: the
 * outermost of those chosen in the panel where there are several, in paint
 * order, bottom first, as `ToolContext.layers` has them, whatever order they
 * were chosen in; else the active layer alone; none with no layer.
 */
export const arrangedIds = (
	root: Element,
	chosen: readonly string[],
	active: string | undefined
): readonly string[] => {
	const outermost = outermostLayers(root, chosen);
	if (outermost.length > 1) return outermost;
	return active === undefined || layerById(root, active) === undefined ? [] : [active];
};

/** How far each box moves for its `edge` to meet `target`'s, along that edge's axis alone, in the order given. */
export const alignOffsets = (
	boxes: readonly Box[],
	target: Box,
	edge: AlignEdge
): readonly Offset[] => {
	const along = ALONG[edge];
	const goal = coordOf(target, along);
	return boxes.map((box) => offsetAlong(along.axis, goal - coordOf(box, along)));
};

const SPACINGS: Readonly<Record<'spaceX' | 'spaceY', Axis>> = { spaceX: 'x', spaceY: 'y' };

const isSpacing = (how: Distribution): how is keyof typeof SPACINGS =>
	how === 'spaceX' || how === 'spaceY';

const centerOf = (box: Box, axis: Axis): number => startOf(box, axis) + sizeOf(box, axis) / 2;

const keyOf = (how: Distribution): ((box: Box) => number) => {
	if (isSpacing(how)) return (box) => centerOf(box, SPACINGS[how]);
	const along = ALONG[how];
	return (box) => coordOf(box, along);
};

type Ranked = Readonly<{ box: Box; index: number }>;

const rankedBy = (boxes: readonly Box[], key: (box: Box) => number): readonly Ranked[] =>
	boxes
		.map((box, index) => ({ box, index }))
		.sort((a, b) => key(a.box) - key(b.box) || a.index - b.index);

type Order = Readonly<{ ranked: readonly Ranked[]; first: Box; last: Box }>;

type Placing = (rank: number, box: Box) => number;

const byEdge = ({ ranked, first, last }: Order, along: Along, within: Box | undefined): Placing => {
	const { axis, at } = along;
	const from =
		within === undefined
			? coordOf(first, along)
			: startOf(within, axis) + sizeOf(first, axis) * at;
	const to =
		within === undefined
			? coordOf(last, along)
			: endOf(within, axis) - sizeOf(last, axis) * (1 - at);
	const step = (to - from) / (ranked.length - 1);
	return (rank, box) => from + step * rank - coordOf(box, along);
};

const sum = (values: readonly number[]): number =>
	values.reduce((total, value) => total + value, 0);

const bySpacing = (
	{ ranked, first, last }: Order,
	axis: Axis,
	within: Box | undefined
): Placing => {
	const from = startOf(within ?? first, axis);
	const to = endOf(within ?? last, axis);
	const sizes = ranked.map(({ box }) => sizeOf(box, axis));
	const gap = (to - from - sum(sizes)) / (ranked.length - 1);
	return (rank, box) => from + sum(sizes.slice(0, rank)) + gap * rank - startOf(box, axis);
};

/**
 * How far each box moves to be distributed `how`, in the order given: the
 * outermost two stay and the rest go evenly between, or, `within` a box (the
 * canvas), the outermost go flush with its sides and the rest evenly between.
 * Too few boxes for it, and none moves.
 */
export const distributeOffsets = (
	boxes: readonly Box[],
	how: Distribution,
	within: Box | undefined
): readonly Offset[] => {
	const ranked = rankedBy(boxes, keyOf(how));
	const first = ranked[0]?.box;
	const last = ranked[ranked.length - 1]?.box;
	if (first === undefined || last === undefined || boxes.length < fewest(within !== undefined))
		return boxes.map(() => STILL);
	const order = { ranked, first, last };
	const axis = isSpacing(how) ? SPACINGS[how] : ALONG[how].axis;
	const placing = isSpacing(how)
		? bySpacing(order, axis, within)
		: byEdge(order, ALONG[how], within);
	const byIndex = new Map(ranked.map(({ box, index }, rank) => [index, placing(rank, box)]));
	return boxes.map((_, index) => offsetAlong(axis, byIndex.get(index) ?? 0));
};

type Measured = Readonly<{ id: string; box: Box }>;

const measure = async (
	ids: readonly string[],
	extent: LayerExtent
): Promise<readonly Measured[]> => {
	const boxes = await Promise.all(ids.map((id) => extent(id).catch(() => undefined)));
	return ids.flatMap((id, index) => {
		const box = boxes[index];
		return box === undefined ? [] : [{ id, box }];
	});
};

const areaBox = (context: ToolContext): Box | undefined => {
	const region = context.region.region;
	if (region === undefined) return undefined;
	return region.inverted
		? canvasBoxOf(context.document.root, context.document.size)
		: boundsOf(areaPolygons(region.path));
};

const alignTarget = (context: ToolContext, alignTo: AlignTo, boxes: readonly Box[]): Box => {
	const canvas = canvasBoxOf(context.document.root, context.document.size);
	if (alignTo === 'canvas') return canvas;
	return areaBox(context) ?? (boxes.length > 1 ? unionBox(boxes) : undefined) ?? canvas;
};

/** How far each of `boxes` moves for `arrangement`, in the order given, in the root's user units. */
export const arrangementOffsets = (
	context: ToolContext,
	arrangement: Arrangement,
	alignTo: AlignTo,
	boxes: readonly Box[]
): readonly Offset[] =>
	arrangement.kind === 'align'
		? alignOffsets(boxes, alignTarget(context, alignTo, boxes), arrangement.edge)
		: distributeOffsets(
				boxes,
				arrangement.how,
				alignTo === 'canvas'
					? canvasBoxOf(context.document.root, context.document.size)
					: undefined
			);

/**
 * The arrangement done to the layers the move tool moves (`movedIds`, from
 * the context's), each measured by `extent` and moved by its own
 * `transform`, by one command; refused whole, and said why, where a layer may
 * not move, as the move tool's drag is. Resolves to whether anything moved.
 */
export const arrangeLayers = async (
	context: ToolContext,
	arrangement: Arrangement,
	alignTo: AlignTo,
	extent: LayerExtent
): Promise<boolean> => {
	const ids = movedIds(context);
	if (ids.length === 0) {
		context.notify(t('layers.noneActive'));
		return false;
	}
	if (draggingLayers() || !mayMove(context, ids)) return false;
	const version = context.document.snapshot().version;
	const measured = await measure(ids, extent);
	if (context.document.snapshot().version !== version || draggingLayers()) return false;
	if (measured.length === 0) {
		context.notify(t('tools.align.nothing'));
		return false;
	}
	const offsets = arrangementOffsets(
		context,
		arrangement,
		alignTo,
		measured.map(({ box }) => box)
	);
	return moveLayersBy(
		context,
		measured.map(({ id }, index) => {
			const [dx, dy] = offsets[index] ?? STILL;
			return { id, dx, dy };
		}),
		arrangement.kind === 'align' ? 'tools.align.aligned' : 'tools.align.distributed'
	);
};
