import type { BezierKnot, BezierPath, Layer, LayerMaskData } from 'ag-psd';

import type { ImportedClipPath } from '../layers.js';

/**
 * A Photoshop layer's masks, as SVG says them (§7, "Import"): its layer mask,
 * a grey picture, as a `<mask>` read by luminance, and its vector mask, paths,
 * as a `<clipPath>`. What is decided here is decided from the file's
 * structure, before a pixel is decoded; `psdRead.ts` decodes the pictures.
 *
 * A mask that is off is left as it is in Photoshop, showing the layer whole,
 * and is not said to be lost. A vector mask SVG cannot say with paths alone,
 * one that subtracts, intersects or excludes, or is inverted, faded or
 * feathered, is taken from the mask Photoshop rendered of it beside the
 * layer mask, its "real" mask, where the file has one, and is left out and
 * said where it has none. A layer mask's density lightens its picture, as in
 * Photoshop; its feather is not drawn, and is said.
 */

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

/** A number in a path, to a thousandth. */
const num = (value: number): string => String(Math.round(value * 1000) / 1000 + 0);

const point = (points: readonly number[], at: number): string =>
	`${num(points[at] ?? 0)} ${num(points[at + 1] ?? 0)}`;

/**
 * A path of Bézier knots as SVG path data: each knot's anchor at 2 and 3,
 * the control point before it at 0 and 1, after it at 4 and 5, in the
 * canvas's pixels; closed back to the first where it is closed.
 */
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

/**
 * The vector mask as paths SVG keeps what is inside any of: one whose paths
 * each add to the shape, neither inverted nor starting from everything, at
 * full density and with no feather. `undefined` for one SVG cannot say so.
 */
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
	// The rendered mask holds the layer mask too, so it stands in only where that is on or absent.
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
