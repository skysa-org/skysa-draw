import type { BlendMode } from '@skysa/draw-core';
import type { AdjustmentLayer, LevelsAdjustmentChannel } from 'ag-psd';

import {
	type Adjustment,
	ADJUSTMENT_PARAMETERS,
	type AdjustmentKind,
	clampTo,
} from '../../drawing/document/adjustmentKinds.js';
import type { ImportedLayer } from '../layers.js';

/**
 * A Photoshop adjustment layer as the editor's own adjustments
 * (`drawing/document/adjustments.ts`; decisions/0006-import.md), where the
 * editor has one for it: which, in the order they apply, and whether they
 * draw it only near what Photoshop does. What `psdRead.ts` does with them,
 * whose layers they apply to, is decided there; this is the arithmetic.
 *
 * The editor's adjustments are the CSS filter functions, so a kind maps
 * exactly only where Photoshop's is one of those, or a straight line through
 * the tones that a brightness and a contrast make between them:
 * - an invert is an invert;
 * - levels and curves are, where they change the three channels alike and
 *   in a straight line: levels at a gamma of 1, a curve of points on one line;
 * - a hue/saturation's lightness is, and its hue and saturation are near,
 *   Photoshop turning hue in HSL where `hue-rotate` turns it by a matrix;
 * - a black & white is a grayscale, near, as its mix of the six colours is
 *   not the luminance's;
 * - a brightness/contrast, an exposure and a vibrance's saturation are near.
 * The rest (colour balance, photo filter, channel mixer, colour lookup,
 * posterize, threshold, gradient map, selective colour), a curve that bends,
 * levels or curves of one channel, a hue/saturation of a range of colours or
 * colorized, a black & white tinted, a vibrance, and an exposure with an
 * offset or a gamma, have no adjustment in the editor: none.
 */

export type MappedAdjustments = Readonly<{ list: readonly Adjustment[]; near: boolean }>;

/** One adjustment, its one parameter at `value`: a kind and the value as the panel shows it. */
type Part = readonly [AdjustmentKind, number];

/** Nearer than this to nothing, a value changes nothing a pixel shows. */
const NOTHING = 1e-3;

/** The one parameter of a kind that a part sets: its first. */
const parameterOf = (kind: AdjustmentKind) => ADJUSTMENT_PARAMETERS[kind][0];

/**
 * The parts as adjustments, each clamped to its slider's range, which makes
 * it near; a part that changes nothing is left out.
 */
const mapped = (parts: readonly Part[], near: boolean): MappedAdjustments => {
	const kept = parts.filter(([, value]) => Math.abs(value) > NOTHING);
	const list = kept.flatMap(([kind, value]): readonly Adjustment[] => {
		const parameter = parameterOf(kind);
		return parameter === undefined
			? []
			: [{ kind, values: { [parameter.name]: clampTo(parameter, value) } }];
	});
	const clamped = kept.some(([kind, value]) => {
		const parameter = parameterOf(kind);
		return parameter !== undefined && clampTo(parameter, value) !== value;
	});
	return { list, near: near || clamped };
};

/**
 * The tones taken along `y = slope × x + intercept`, each 0 to 1, as a
 * brightness, a slope `a`, and a contrast, a slope `c` about the middle,
 * after an invert, `1 − x`, for a line that falls. SVG holds each
 * primitive's tones between 0 and 1, so the order matters: a brightness
 * first, `c × a × x + (1 − c) / 2`, is exact where it lifts no tone past
 * white that the contrast would bring back, `a ≤ 1` or `c ≥ 1`; a contrast
 * first, `a × c × x + a × (1 − c) / 2`, where it takes no tone past white
 * that the brightness would not take there too, `c ≤ 1` or `a ≥ 1`. One of
 * the two is, for any line that rises, while each is in its slider's range,
 * which `mapped` says.
 */
const lineOf = (slope: number, intercept: number, near: boolean): MappedAdjustments => {
	if (slope < 0) {
		const rising = lineOf(-slope, slope + intercept, near);
		return {
			list: [...mapped([['invert', 100]], false).list, ...rising.list],
			near: rising.near,
		};
	}
	const firstContrast = 1 - 2 * intercept;
	const thenBrightness = slope + 2 * intercept;
	const brightnessFirst =
		firstContrast > 0
			? mapped(
					[
						['brightness', (slope / firstContrast - 1) * 100],
						['contrast', (firstContrast - 1) * 100],
					],
					near || (slope / firstContrast > 1 && firstContrast < 1)
				)
			: undefined;
	const contrastFirst =
		thenBrightness > 0
			? mapped(
					[
						['contrast', (slope / thenBrightness - 1) * 100],
						['brightness', (thenBrightness - 1) * 100],
					],
					near || (slope / thenBrightness > 1 && thenBrightness < 1)
				)
			: undefined;
	const exact = [brightnessFirst, contrastFirst].find((each) => each?.near === false);
	return exact ?? brightnessFirst ?? contrastFirst ?? mapped([['contrast', -100]], true);
};

/**
 * The tones from `(x0, y0)` to `(x1, y1)` on Photoshop's scale of 0 to 255,
 * flat past either end as Photoshop holds them: a line, which SVG clamps at
 * 0 and 1, so it is exact where each end is at an edge, of what goes in or
 * of what comes out.
 */
const rampOf = (x0: number, y0: number, x1: number, y1: number): MappedAdjustments | undefined => {
	if (!(x1 > x0)) return undefined;
	const slope = (y1 - y0) / (x1 - x0);
	const intercept = (y0 - slope * x0) / 255;
	const held = (x: number, y: number, edge: number): boolean =>
		x === edge || (slope > 0 && y === edge) || (slope < 0 && y === 255 - edge);
	return lineOf(slope, intercept, !held(x0, y0, 0) || !held(x1, y1, 255));
};

const UNCHANGED_LEVELS: LevelsAdjustmentChannel = {
	shadowInput: 0,
	highlightInput: 255,
	shadowOutput: 0,
	highlightOutput: 255,
	midtoneInput: 1,
};

const unchangedLevels = (channel: LevelsAdjustmentChannel | undefined): boolean =>
	channel === undefined ||
	(Object.keys(UNCHANGED_LEVELS) as (keyof LevelsAdjustmentChannel)[]).every(
		(key) => Math.abs(channel[key] - UNCHANGED_LEVELS[key]) < 0.005
	);

type CurvePoints = readonly Readonly<{ input: number; output: number }>[];

const unchangedCurve = (points: CurvePoints | undefined): boolean =>
	points === undefined ||
	points.length === 0 ||
	points.every((point) => point.input === point.output);

/** Whether every point is on the line from the first to the last, to half a level. */
const straight = (points: CurvePoints): boolean => {
	const first = points[0];
	const last = points.at(-1);
	if (first === undefined || last === undefined || last.input === first.input) return false;
	const slope = (last.output - first.output) / (last.input - first.input);
	return points.every(
		(point) =>
			Math.abs(first.output + slope * (point.input - first.input) - point.output) <= 0.5
	);
};

const NONE: MappedAdjustments = { list: [], near: false };

const nearly = (parts: readonly Part[]): MappedAdjustments => mapped(parts, true);

type Of<Type extends AdjustmentLayer['type']> = Extract<AdjustmentLayer, { type: Type }>;

const levelsOf = (adjustment: Of<'levels'>): MappedAdjustments | undefined => {
	const [all, ...channels] = adjustment.channels ?? [];
	if (!channels.every(unchangedLevels)) return undefined;
	if (all === undefined || unchangedLevels(all)) return NONE;
	if (Math.abs(all.midtoneInput - 1) >= 0.005) return undefined;
	return rampOf(all.shadowInput, all.shadowOutput, all.highlightInput, all.highlightOutput);
};

const curvesOf = (adjustment: Of<'curves'>): MappedAdjustments | undefined => {
	// A curve drawn with the pencil is a table of 256 levels a channel.
	if (adjustment.values !== undefined) return undefined;
	const [all, ...channels] = adjustment.channels ?? [];
	if (!channels.every(unchangedCurve)) return undefined;
	if (all === undefined || unchangedCurve(all)) return NONE;
	const points = [...all].sort((one, other) => one.input - other.input);
	const first = points[0];
	const last = points.at(-1);
	if (!straight(points) || first === undefined || last === undefined) return undefined;
	return rampOf(first.input, first.output, last.input, last.output);
};

const hueSaturationOf = (adjustment: Of<'hue/saturation'>): MappedAdjustments | undefined => {
	const ranges = [
		adjustment.reds,
		adjustment.yellows,
		adjustment.greens,
		adjustment.cyans,
		adjustment.blues,
		adjustment.magentas,
	];
	const ranged = ranges.some(
		(range) =>
			range !== undefined &&
			(range.hue !== 0 || range.saturation !== 0 || range.lightness !== 0)
	);
	if (adjustment.colorize === true || ranged) return undefined;
	const { hue = 0, saturation = 0, lightness = 0 } = adjustment.master ?? {};
	// Lightness takes the tones toward black, a brightness, or toward white.
	const light =
		lightness <= 0
			? mapped([['brightness', lightness]], false)
			: lineOf(1 - lightness / 100, lightness / 100, false);
	const turned = mapped(
		[
			['hue', hue],
			['saturation', saturation],
		],
		hue !== 0 || saturation !== 0
	);
	return { list: [...turned.list, ...light.list], near: turned.near || light.near };
};

const exposureOf = (adjustment: Of<'exposure'>): MappedAdjustments | undefined => {
	if (Math.abs(adjustment.offset ?? 0) > NOTHING) return undefined;
	if (Math.abs((adjustment.gamma ?? 1) - 1) > NOTHING) return undefined;
	// Stops of light, which is linear, as a slope on tones, which are not.
	return nearly([['brightness', (2 ** ((adjustment.exposure ?? 0) / 2.2) - 1) * 100]]);
};

/** Each kind the editor has adjustments for, by Photoshop's name; the rest have none. */
const MAPS: Readonly<{
	[Type in AdjustmentLayer['type']]?: (adjustment: Of<Type>) => MappedAdjustments | undefined;
}> = {
	invert: () => mapped([['invert', 100]], false),
	levels: levelsOf,
	curves: curvesOf,
	'hue/saturation': hueSaturationOf,
	'black & white': (adjustment) =>
		adjustment.useTint === true ? undefined : nearly([['grayscale', 100]]),
	// Matched at the middle grey: Photoshop's brightness lifts it by
	// `brightness / 255`, a brightness of `1 + 2 × brightness / 255` too.
	'brightness/contrast': (adjustment) =>
		nearly([
			['brightness', ((adjustment.brightness ?? 0) * 200) / 255],
			['contrast', adjustment.contrast ?? 0],
		]),
	exposure: exposureOf,
	vibrance: (adjustment) =>
		Math.abs(adjustment.vibrance ?? 0) > NOTHING
			? undefined
			: nearly([['saturation', adjustment.saturation ?? 0]]),
};

/** The adjustment as the editor's, or none where the editor has no adjustment for it. */
export const mapPsdAdjustment = (adjustment: AdjustmentLayer): MappedAdjustments | undefined => {
	// The map for the adjustment's own type, which takes it.
	const map = MAPS[adjustment.type] as
		((adjustment: AdjustmentLayer) => MappedAdjustments | undefined) | undefined;
	return map?.(adjustment);
};

/** The kinds whose amount above nothing can take a tone past white, which SVG holds there. */
const CLIPPING: readonly AdjustmentKind[] = ['brightness', 'contrast', 'saturation'];

/**
 * The adjustments at an opacity, 0 to 1: each value taken toward nothing by
 * it, as every one of the editor's is nothing at 0. Photoshop mixes the
 * adjusted tones, held between black and white, with the tones under them
 * by the opacity; taking the value toward nothing is that mix exactly for
 * one adjustment whose primitive is a line or a matrix in its value and
 * takes no tone past black or white: an invert, a grayscale, or a
 * brightness, contrast or saturation that lowers. It is near for more than
 * one, a hue turn, or a brightness, contrast or saturation that raises, which
 * can take a tone past white, where Photoshop mixes the white and SVG the
 * tone the lower slope makes.
 */
export const fadedBy = (mapped: MappedAdjustments, opacity: number): MappedAdjustments => {
	if (!(opacity < 1)) return mapped;
	const share = Math.max(0, opacity);
	return {
		list: mapped.list.map((adjustment) => ({
			kind: adjustment.kind,
			values: Object.fromEntries(
				Object.entries(adjustment.values).map(([name, value]) => [name, value * share])
			),
		})),
		near:
			mapped.near ||
			mapped.list.length > 1 ||
			mapped.list.some(
				(adjustment) =>
					adjustment.kind === 'hue' ||
					(CLIPPING.includes(adjustment.kind) && (adjustment.values.amount ?? 0) > 0)
			),
	};
};

/** The adjustment layer's name, which a group made for it takes. */
type Named = Readonly<{ name?: string }>;

/**
 * `layer` with the adjustments after its own, where it has no filter of its
 * own, its styles', for them to take the place of: a layer has one filter.
 */
const withAdjustments = (
	layer: ImportedLayer,
	list: readonly Adjustment[]
): ImportedLayer | undefined =>
	layer.filter === undefined
		? { ...layer, adjustments: [...(layer.adjustments ?? []), ...list] }
		: undefined;

const wrapped = (
	layers: readonly ImportedLayer[],
	list: readonly Adjustment[],
	named: Named,
	look: Readonly<{ opacity?: number; blend?: BlendMode }> = {}
): ImportedLayer => ({ kind: 'group', ...named, ...look, adjustments: list, children: layers });

/**
 * The layers under an adjustment layer that is not clipped, `below`, bottom
 * first, as it applies to them all: one layer with no filter of its own
 * takes the adjustments as its own, and more, or one with its styles'
 * filter, are put in a group of the adjustment layer's name, which takes
 * them. An adjustment over nothing changes nothing.
 */
export const adjustedAll = (
	below: readonly ImportedLayer[],
	list: readonly Adjustment[],
	named: Named
): readonly ImportedLayer[] => {
	const [only] = below;
	if (only === undefined) return below;
	const merged = below.length === 1 ? withAdjustments(only, list) : undefined;
	return [merged ?? wrapped(below, list, named)];
};

/**
 * The layers under an adjustment layer clipped to the one under its run,
 * `below`, bottom first, as it applies to that layer and the layers clipped
 * to it under the adjustment: the layer alone, with no filter of its own,
 * takes the adjustments as its own; else it and they are put in a group of
 * the adjustment layer's name, which takes them, and the layer's opacity and
 * blend mode, which Photoshop gives the whole of a clipping mask. Layers
 * clipped above the adjustment are clipped to the group.
 */
export const adjustedRun = (
	below: readonly ImportedLayer[],
	list: readonly Adjustment[],
	named: Named
): readonly ImportedLayer[] => {
	const at = below.reduce((found, layer, index) => (layer.clipped === true ? found : index), -1);
	const base = below[at];
	if (base === undefined) return adjustedAll(below, list, named);
	const under = below.slice(0, at);
	const run = below.slice(at + 1);
	const merged = run.length === 0 ? withAdjustments(base, list) : undefined;
	if (merged !== undefined) return [...under, merged];
	const { opacity, blend } = base;
	const inner: ImportedLayer = { ...base, opacity: 1, blend: 'normal' };
	const look = {
		...(opacity === undefined ? {} : { opacity }),
		...(blend === undefined ? {} : { blend }),
	};
	return [...under, wrapped([inner, ...run], list, named, look)];
};
