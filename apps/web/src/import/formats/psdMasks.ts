import type { BezierKnot, BezierPath, Layer, LayerMaskData } from 'ag-psd';

import type { ImportedClipPath } from '../layers.js';

/** Which picture masks the layer: its layer mask, the one Photoshop rendered of both its masks, or none. */
export type MaskSource = 'user' | 'real' | undefined;

/** What of a layer's masks is kept, and how, and whether any of them is left out. */
export type MaskPlan = Readonly<{
	source: MaskSource;
	clipPath: ImportedClipPath | undefined;
	lost: boolean;
}>;

const NONE: MaskPlan = { source: undefined, clipPath: undefined, lost: false };

const isOn = (mask: LayerMaskData | undefined): mask is LayerMaskData =>
	mask !== undefined && mask.disabled !== true;

const num = (value: number): string => String(Math.round(value * 1000) / 1000 + 0);

const point = (points: readonly number[], at: number): string =>
	`${num(points[at] ?? 0)} ${num(points[at + 1] ?? 0)}`;

const dataOf = (path: BezierPath): string => {
	const knots: readonly BezierKnot[] = path.knots;
	const [first] = knots;
	if (first === undefined) return '';
	const curve = (from: BezierKnot, to: BezierKnot): string =>
		` C${point(from.points, 4)} ${point(to.points, 0)} ${point(to.points, 2)}`;
	const segments = knots.slice(1).map((knot, index) => curve(knots[index] ?? first, knot));
	const close = path.open ? '' : `${curve(knots.at(-1) ?? first, first)}Z`;
	return `M${point(first.points, 2)}${segments.join('')}${close}`;
};

const clipPathOf = (layer: Layer): ImportedClipPath | undefined => {
	const vector = layer.vectorMask;
	const mask = layer.mask;
	const paths = (vector?.paths ?? []).filter((path) => path.knots.length > 1);
	const adds = paths.every(
		(path) => path.operation === undefined || path.operation === 'combine'
	);
	if (
		vector === undefined ||
		vector.invert === true ||
		vector.fillStartsWithAllPixels === true ||
		!adds ||
		(mask?.vectorMaskDensity ?? 1) < 1 ||
		(mask?.vectorMaskFeather ?? 0) > 0
	) {
		return undefined;
	}
	return {
		paths: paths.map((path) => ({
			d: dataOf(path),
			rule: path.fillRule === 'non-zero' ? 'nonzero' : 'evenodd',
		})),
	};
};

/** Whether the layer has a vector mask that is on and has a shape to it. */
export const hasVectorMask = (layer: Layer): boolean =>
	layer.vectorMask !== undefined &&
	layer.vectorMask.disable !== true &&
	layer.vectorMask.paths.some((path) => path.knots.length > 1);

/**
 * The layer mask, where it is one of its own: on, and not only the
 * rendering of the vector mask, which Photoshop keeps in the same record.
 */
export const hasUserMask = (layer: Layer): boolean =>
	isOn(layer.mask) && layer.mask.fromVectorData !== true;

/**
 * What is kept of the layer's masks. `clipped` says the layer is a group
 * clipped to the one below it, whose `mask` the clip takes: a group's layer
 * mask is its `mask` too, so it is left out there.
 */
export const maskPlanOf = (layer: Layer, clippedGroup: boolean): MaskPlan => {
	const user = hasUserMask(layer);
	const vector = hasVectorMask(layer);
	if (!user && !vector) return NONE;
	const clipPath = vector ? clipPathOf(layer) : undefined;
	const real = layer.realMask;
	const userOff = layer.mask?.disabled === true && layer.mask.fromVectorData !== true;
	const useReal = vector && clipPath === undefined && isOn(real) && !userOff;
	const source: MaskSource = useReal ? 'real' : user ? 'user' : undefined;
	const feathered = user && (layer.mask?.userMaskFeather ?? 0) > 0;
	const vectorLost = vector && clipPath === undefined && !useReal;
	if (clippedGroup && source !== undefined) {
		return { source: undefined, clipPath, lost: true };
	}
	return { source, clipPath, lost: feathered || vectorLost };
};

/** The mask record the plan's picture comes from. */
export const maskDataOf = (layer: Layer, source: MaskSource): LayerMaskData | undefined =>
	source === 'real' ? layer.realMask : source === 'user' ? layer.mask : undefined;

/** How far a mask's grey shows the layer, 0 to 1, from its byte and the mask's density. */
export const densityOf = (layer: Layer, source: MaskSource): number =>
	source === 'user' ? Math.min(1, Math.max(0, layer.mask?.userMaskDensity ?? 1)) : 1;
