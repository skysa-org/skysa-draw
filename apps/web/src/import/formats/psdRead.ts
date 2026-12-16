import type { BlendMode } from '@skysa/draw-core';
import {
	type BlendMode as PsdBlendMode,
	getCompositeImageData,
	getLayerImageData,
	getLayerMaskImageData,
	getLayerRealMaskImageData,
	initializeCanvas,
	type Layer,
	type LayerMaskData,
	type PixelData,
	type Psd,
	readPsd,
} from 'ag-psd';

import { type ImportRefusal, ImportRefused, refusalOf } from '../formats.js';
import type {
	ImportedDrawing,
	ImportedImage,
	ImportedLayer,
	ImportedMask,
	ImportLoss,
} from '../layers.js';
import { dataUrlOf } from '../picture.js';
import { pngOf, type RowOf } from '../png.js';
import {
	adjustedAll,
	adjustedRun,
	fadedBy,
	type MappedAdjustments,
	mapPsdAdjustment,
} from './psdAdjustments.js';
import { type Box, gradientPaintOf, type Paint } from './psdGradient.js';
import {
	densityOf,
	hasUserMask,
	hasVectorMask,
	maskDataOf,
	type MaskPlan,
	maskPlanOf,
} from './psdMasks.js';
import { DEFAULT_ANGLE, type Styled, stylesOf } from './psdStyles.js';
import { type TextBody, textBodyOf, type TextPaint } from './psdText.js';

/**
 * A Photoshop file, PSD or its large form PSB, opened as a drawing of its
 * canvas's size (§7, "Import"), read by `ag-psd`: each pixel layer a raster
 * layer holding its pixels as a PNG at its bounds, each group a group, with
 * its name, visibility, opacity, blend mode and lock, a pixel layer's colour
 * and gradient overlays painted into the pixels they cover (`psdGradient.ts`), a clipping mask as the editor's
 * own clip, a layer mask as an SVG `<mask>`, a vector mask as a `<clipPath>`
 * (`psdMasks.ts`), and the drop shadows, glows, strokes and inner shadows of
 * its styles as a filter of its own (`psdStyles.ts`), and an adjustment layer
 * as the editor's own adjustments where it has them (`psdAdjustments.ts`),
 * on the layers it applies to. What a drawing cannot
 * hold is left out and named: a text layer is the editor's own text where
 * it can say it (`psdText.ts`), with its pixels kept beside it, hidden,
 * where it says it only near, and the pixels Photoshop drew it with where it
 * cannot, the adjustment layers the editor has no adjustment for are
 * dropped, and so are the other layer
 * styles and the blend modes CSS has no name for. A file whose
 * layers show nothing of their own, as a flattened one, is its composite
 * picture. Each layer's pixels are written as a PNG by the app's own encoder
 * (`../png.ts`), and a file that says it holds more pixels than a drawing
 * can is refused before any of them is decoded.
 */

/**
 * The pixels `ag-psd` decodes are plain arrays of ours rather than a
 * canvas's `ImageData`: no canvas is needed to read a file, in a test as in
 * the page, and none premultiplies what it holds. Nothing here asks it for a
 * canvas.
 */
initializeCanvas(
	() => {
		throw new Error('a Photoshop file is read without a canvas');
	},
	(width, height) =>
		({ width, height, data: new Uint8ClampedArray(width * height * 4) }) as ImageData
);

/**
 * The most pixels one layer, or the canvas, may have: a layer's pixels are
 * held whole while it is encoded, and a file can say a layer is far larger
 * than the bytes it holds.
 */
const MOST_PIXELS = 8192 * 8192;

/**
 * The most bytes the whole file's pixels may take decoded, every layer's
 * and the canvas's together, worked out from the file's own figures before
 * any is decoded. One layer's are held at a time, but each ends as a PNG in
 * the drawing's text, which is held whole, in memory and in the store, on a
 * phone as on a desktop. 512 MiB is two and a half times the largest file
 * opened (`IMPORT_MAX_BYTES`, 200 MiB), about what an honest file that size
 * decodes to, as Photoshop's run-length and zip compression shrink pixels
 * two to five times; a file that says it holds more than that, as a small
 * hostile one can, is refused before a pixel of it is decoded.
 */
const MOST_DECODED_BYTES = 512 * 1024 * 1024;

/** The blend modes CSS's `mix-blend-mode` has, by Photoshop's names; the rest are dropped. */
const BLENDS: Readonly<Partial<Record<PsdBlendMode, BlendMode>>> = {
	normal: 'normal',
	darken: 'darken',
	multiply: 'multiply',
	'color burn': 'color-burn',
	lighten: 'lighten',
	screen: 'screen',
	'color dodge': 'color-dodge',
	'linear dodge': 'plus-lighter',
	overlay: 'overlay',
	'soft light': 'soft-light',
	'hard light': 'hard-light',
	difference: 'difference',
	exclusion: 'exclusion',
	hue: 'hue',
	saturation: 'saturation',
	color: 'color',
	luminosity: 'luminosity',
};

/** A group's default: its layers blend with what is below it, as SVG's groups do. */
const PASS_THROUGH: PsdBlendMode = 'pass through';

const isGroup = (layer: Layer): boolean => layer.children !== undefined;

const isAdjustment = (layer: Layer): boolean => layer.adjustment !== undefined;

/** Whether a group is drawn on its own and then blended, not passing its layers' blends through to what is under it. */
const isolates = (group: Layer): boolean =>
	group.blendMode !== undefined && group.blendMode !== PASS_THROUGH;

/**
 * Whether the layer's overlays can be painted into its pixels: a layer of
 * pixels, not a group, which has none to paint them into, and not blended
 * with them as a group, where the fill's opacity fades the overlays too.
 */
const paintable = (layer: Layer): boolean =>
	!isGroup(layer) && layer.blendInteriorElements !== true && layer.effects?.disabled !== true;

/**
 * The layer's colour overlay where it has one the app paints: one, in
 * normal blend, of a colour given as red, green and blue, as an RGB file's
 * are; a style that is off is none.
 */
const colourOverlayOf = (layer: Layer): Paint | undefined => {
	const fills = (layer.effects?.solidFill ?? []).filter((fill) => fill.enabled !== false);
	const [fill] = fills;
	const color = fill?.color;
	if (
		fills.length !== 1 ||
		(fill?.blendMode ?? 'normal') !== 'normal' ||
		color === undefined ||
		!('r' in color)
	)
		return undefined;
	const opacity = fill?.opacity ?? 1;
	const tint = { red: color.r, green: color.g, blue: color.b, opacity };
	return { tintAt: () => tint, opacity, even: true };
};

/**
 * The overlays the app paints into the layer's pixels, bottom first, as
 * Photoshop lays them: its gradient overlays, the first it lists on top, and
 * its colour overlay over them; with whether the colour overlay and every
 * gradient overlay that is on are among them, and whether any is painted
 * not quite as Photoshop draws it.
 */
type Overlays = Readonly<{
	paints: readonly Paint[];
	colour: boolean;
	gradients: boolean;
	near: boolean;
}>;

const NO_OVERLAYS: Overlays = { paints: [], colour: false, gradients: false, near: false };

const overlaysOf = (layer: Layer, canvas: Canvas): Overlays => {
	if (!paintable(layer)) return NO_OVERLAYS;
	const colour = colourOverlayOf(layer);
	const on = (layer.effects?.gradientOverlay ?? []).filter((style) => style.enabled !== false);
	const canvasBox = { x: 0, y: 0, width: canvas.width, height: canvas.height };
	const gradients = [...on].reverse().flatMap((style) => {
		const painted = gradientPaintOf(style, boundsOf(layer), canvasBox);
		return painted === undefined ? [] : [painted];
	});
	return {
		paints: [...gradients.map((each) => each.paint), ...(colour === undefined ? [] : [colour])],
		colour: colour !== undefined,
		gradients: gradients.length === on.length,
		near: gradients.some((each) => each.near),
	};
};

/** The blend mode a layer keeps, where CSS has a name for it. */
const blendLost = (layer: Layer): boolean =>
	layer.blendMode !== undefined &&
	layer.blendMode !== PASS_THROUGH &&
	BLENDS[layer.blendMode] === undefined;

/** What the file says of its lighting and canvas, which every layer is converted against. */
type Context = Readonly<{
	canvas: Canvas;
	angle: number;
	/** The adjustment layers whose masks hide some of them (`masksHide`), each decoded once. */
	masked: ReadonlySet<Layer>;
}>;

/**
 * How opaque the layer's own paint is under its styles: its fill's opacity,
 * or, with overlays painted into it, the overlays over its pixels at that,
 * each at the most opaque it is anywhere.
 */
const paintAlphaOf = (layer: Layer, canvas: Canvas): number =>
	1 -
	overlaysOf(layer, canvas).paints.reduce(
		(clear, paint) => clear * (1 - paint.opacity),
		1 - (layer.fillOpacity ?? 1)
	);

const styledOf = (layer: Layer, context: Context): Styled => {
	const overlays = overlaysOf(layer, context.canvas);
	return stylesOf(layer, {
		angle: context.angle,
		fill: paintAlphaOf(layer, context.canvas),
		overlaid: overlays.colour,
		graded: overlays.gradients,
	});
};

/**
 * Whether the overlays painted into the layer are not as Photoshop draws
 * them: one painted near, or, under a filter that fades the paint by one
 * opacity everywhere, an overlay not as opaque everywhere over a fill that
 * shows through it.
 */
const overlaysLost = (layer: Layer, context: Context): boolean => {
	const overlays = overlaysOf(layer, context.canvas);
	return (
		overlays.near ||
		(styledOf(layer, context).filter !== undefined &&
			(layer.fillOpacity ?? 1) < 1 &&
			overlays.paints.some((paint) => !paint.even))
	);
};

/**
 * Whether a layer is clipped to the one under it, and to what: to the
 * nearest layer below it among its siblings that is not clipped itself, as
 * Photoshop clips each of a run of clipped layers to the one under the run;
 * not at all with none below it, as Photoshop draws it. A layer clipped to
 * an adjustment layer is not clipped: an adjustment layer covers the whole
 * canvas, so that is the clip, where it is shown whole, with no mask, at
 * full opacity and in normal blend; otherwise the clip is lost, and that is
 * said.
 */
type Clip = 'none' | 'clipped' | 'lost';

/** The layer a clipped one at `index` is clipped to, where it is clipped. */
const clipBaseOf = (layers: readonly Layer[], index: number): Layer | undefined =>
	layers[index]?.clipping === true
		? layers
				.slice(0, index)
				.reverse()
				.find((each) => each.clipping !== true)
		: undefined;

const clipOf = (layers: readonly Layer[], index: number, context: Context): Clip => {
	const base = clipBaseOf(layers, index);
	if (base === undefined) return 'none';
	if (!isAdjustment(base)) return 'clipped';
	return plainAdjustment(base, context) ? 'none' : 'lost';
};

/** Whether the layer at `index` is an adjustment layer clipped to a layer that is not one. */
const clippedToLayer = (layers: readonly Layer[], index: number): boolean => {
	const base = clipBaseOf(layers, index);
	return base !== undefined && !isAdjustment(base);
};

/**
 * Whether the clip shows more of the layer than Photoshop does: the editor's
 * clip is the layer under it as drawn (`drawing/document/clip.ts`), its
 * styles included, where Photoshop's is its pixels alone, so a clipped layer
 * also shows over a shadow, a glow or a stroke outside its base, which is said.
 */
const clipWidened = (layers: readonly Layer[], index: number, context: Context): boolean => {
	const base = clipBaseOf(layers, index);
	return base !== undefined && !isAdjustment(base) && styledOf(base, context).outside;
};

const planOf = (layer: Layer, clip: Clip): MaskPlan =>
	maskPlanOf(layer, isGroup(layer) && clip === 'clipped');

/** Whether anything of the layer itself, its blend, styles, masks or clip, does not come through as it was. */
const layerLost = (layer: Layer, clip: Clip, context: Context): boolean =>
	blendLost(layer) ||
	clip === 'lost' ||
	planOf(layer, clip).lost ||
	styledOf(layer, context).lost ||
	overlaysLost(layer, context);

/** Whether any layer kept, or any inside it, loses something of itself. */
const effectsLostIn = (layers: readonly Layer[], context: Context): boolean =>
	layers.some(
		(layer, index) =>
			!isAdjustment(layer) &&
			(layerLost(layer, clipOf(layers, index, context), context) ||
				clipWidened(layers, index, context) ||
				effectsLostIn(layer.children ?? [], context))
	);

/** Every layer, groups and what they hold, depth first. */
const everyLayer = (layers: readonly Layer[]): readonly Layer[] =>
	layers.flatMap((layer) => [layer, ...everyLayer(layer.children ?? [])]);

/**
 * What of the adjustment layers did not come through as they were: one
 * left out, or one drawn only near Photoshop, which includes one not
 * clipped inside a group that passes its layers through, as it applies in
 * Photoshop to what is under the group too, and here to the group's layers.
 */
const adjustmentLossesIn = (
	layers: readonly Layer[],
	isolated: boolean,
	context: Context
): readonly ImportLoss[] =>
	layers.flatMap((layer, index): readonly ImportLoss[] => {
		if (isGroup(layer))
			return adjustmentLossesIn(layer.children ?? [], isolates(layer), context);
		if (!isAdjustment(layer)) return [];
		const kept = keptAdjustmentsOf(layer, context);
		if (kept === undefined) return ['adjustmentsDropped'];
		const spills = !isolated && !clippedToLayer(layers, index);
		// Clipped to a layer with styles, it is drawn over the styles too,
		// where Photoshop changes the layer's own pixels and leaves them.
		const base = clippedToLayer(layers, index) ? clipBaseOf(layers, index) : undefined;
		const overStyles = base !== undefined && styledOf(base, context).filter !== undefined;
		return kept.list.length > 0 && (kept.near || spills || overStyles)
			? ['adjustmentsNear']
			: [];
	});

/** What of the layers did not come through, each kind once. */
const lostOf = (layers: readonly Layer[], context: Context): readonly ImportLoss[] => {
	const adjustments = adjustmentLossesIn(layers, true, context);
	const texts = textPlansIn(layers, context);
	return [
		texts.some((plan) => plan === undefined) ? (['textRasterized'] as const) : [],
		texts.some((plan) => plan === 'unread') ? (['textUnread'] as const) : [],
		texts.some((plan) => typeof plan === 'object' && plan.near)
			? (['textApproximated'] as const)
			: [],
		effectsLostIn(layers, context) ? (['effectsDropped'] as const) : [],
		adjustments.includes('adjustmentsDropped') ? (['adjustmentsDropped'] as const) : [],
		adjustments.includes('adjustmentsNear') ? (['adjustmentsNear'] as const) : [],
	].flat();
};

const GAMMA = 1 / 2.2;

/**
 * Row `y` of the pixels, 8 bits a channel, made from that row alone: a
 * 16-bit file's are shifted down, and a 32-bit file's, which are linear,
 * take the gamma `ag-psd` gives them when it draws one on a canvas.
 */
const rowsOf =
	({ width, data }: PixelData): RowOf =>
	(y) => {
		const start = y * width * 4;
		const end = start + width * 4;
		if (data instanceof Uint16Array) {
			return new Uint8Array(data.subarray(start, end).map((value) => value >> 8));
		}
		if (data instanceof Float32Array) {
			return new Uint8ClampedArray(
				data
					.subarray(start, end)
					.map((value, index) =>
						Math.round((index % 4 === 3 ? value : Math.max(0, value) ** GAMMA) * 255)
					)
			);
		}
		return data.subarray(start, end);
	};

const boundsOf = (layer: Layer) => {
	const x = layer.left ?? 0;
	const y = layer.top ?? 0;
	return {
		x,
		y,
		width: Math.max(0, (layer.right ?? 0) - x),
		height: Math.max(0, (layer.bottom ?? 0) - y),
	};
};

type ReadsSync = new () => Readonly<{ readAsDataURL: (blob: Blob) => string }>;

/**
 * A PNG as a `data:` URL: in a worker by its `FileReaderSync`, which is the
 * browser's own and many times faster than `btoa` over a large picture, and
 * by `btoa` where there is none, on the page's thread or in a test.
 */
const pngUrlOf = (png: Uint8Array<ArrayBuffer>): string => {
	const Reader = (globalThis as Partial<Readonly<{ FileReaderSync: ReadsSync }>>).FileReaderSync;
	return Reader === undefined
		? dataUrlOf(png, 'image/png')
		: new Reader().readAsDataURL(new Blob([png], { type: 'image/png' }));
};

/**
 * The overlays laid over a pixel of the layer's paint at the fill's
 * opacity, bottom first: how opaque the whole is, and, for each channel,
 * the overlays' colour, premultiplied, and how much of the pixel's own
 * shows through them.
 */
type Mix = Readonly<{ opacity: number; painted: readonly number[]; kept: number }>;

const mixAt = (paints: readonly Paint[], fill: number, x: number, y: number): Mix =>
	paints.reduce<Mix>(
		(below, paint) => {
			const tint = paint.tintAt(x, y);
			const colors = [tint.red, tint.green, tint.blue];
			return {
				opacity: tint.opacity + below.opacity * (1 - tint.opacity),
				painted: colors.map(
					(color, channel) =>
						color * tint.opacity + (below.painted[channel] ?? 0) * (1 - tint.opacity)
				),
				kept: below.kept * (1 - tint.opacity),
			};
		},
		{ opacity: fill, painted: [0, 0, 0], kept: fill }
	);

/** What is painted over a layer's pixels, and where they are on the canvas. */
type Painting = Readonly<{
	paints: readonly Paint[];
	fill: number;
	faded: boolean;
	at: Box;
}>;

/**
 * The rows with the overlays painted over the layer's own pixels, as
 * Photoshop paints a style: over the pixels at the fill's opacity, in the
 * shape of the pixels at their own, so that a fill of none leaves the
 * overlays alone. Where the layer has a filter, which fades its paint itself
 * (`paintAlphaOf`), only the colour is painted, and the alpha left whole for
 * the filter to draw the styles from.
 */
const overlaid =
	(rowOf: RowOf, { paints, fill, faded, at }: Painting): RowOf =>
	(y) => {
		const row = rowOf(y);
		const mixes = Array.from({ length: at.width }, (_, column) =>
			mixAt(paints, fill, at.x + column, at.y + y)
		);
		return Uint8ClampedArray.from(row, (value, index) => {
			const pixel = Math.floor(index / 4);
			const alpha = (row[pixel * 4 + 3] ?? 0) / 255;
			const mix = mixes[pixel] ?? { opacity: fill, painted: [0, 0, 0], kept: fill };
			const shown = alpha * mix.opacity;
			if (index % 4 === 3) return Math.round((faded ? shown : alpha) * 255);
			if (shown === 0) return 0;
			return Math.round(((mix.painted[index % 4] ?? 0) + value * mix.kept) / mix.opacity);
		});
	};

/** The pixels as a PNG `data:` URL, the layer's overlays painted where it has any (`overlaid`). */
const hrefOf = (pixels: PixelData, painting?: Painting): string => {
	const rows = rowsOf(pixels);
	return pngUrlOf(
		pngOf(
			pixels.width,
			pixels.height,
			painting === undefined || painting.paints.length === 0 ? rows : overlaid(rows, painting)
		)
	);
};

type Canvas = Readonly<{ width: number; height: number }>;

/**
 * Whether the layer has pixels the canvas shows: none where it is empty, or
 * wholly past the canvas's edge, where Photoshop keeps what was moved off it.
 */
const showsPixels = (layer: Layer, canvas: Canvas): boolean => {
	const { x, y, width, height } = boundsOf(layer);
	return (
		width > 0 &&
		height > 0 &&
		x < canvas.width &&
		y < canvas.height &&
		x + width > 0 &&
		y + height > 0
	);
};

/**
 * A layer's pixels, decoded only now, so that one layer's are held at a
 * time. A layer wholly past the canvas's edge is kept as an empty one, its
 * pixels not decoded: they are not seen, and would only weigh the drawing.
 */
const imageOf = (layer: Layer, canvas: Canvas, faded: boolean): ImportedImage | undefined => {
	if (!showsPixels(layer, canvas)) return undefined;
	const pixels = getLayerImageData(layer);
	const at = boundsOf(layer);
	const painting = {
		paints: overlaysOf(layer, canvas).paints,
		fill: layer.fillOpacity ?? 1,
		faded,
		at: { ...at, width: pixels?.width ?? 0 },
	};
	return pixels === undefined ? undefined : { ...at, href: hrefOf(pixels, painting) };
};

/**
 * The layer's opacity and its fill's, as one, where it has no filter: a
 * fill's opacity leaves a layer's styles as they are, and with none drawn
 * what is left of it is the layer's pixels at both; where an overlay is
 * painted into them, the fill's opacity is painted with it. Where it has a
 * filter, the filter fades the layer's paint by its fill and not its styles
 * (`psdStyles.ts`), and the layer keeps its own opacity alone.
 */
const opacityOf = (layer: Layer, filtered: boolean, canvas: Canvas): number =>
	(layer.opacity ?? 1) *
	(filtered || overlaysOf(layer, canvas).paints.length > 0 ? 1 : (layer.fillOpacity ?? 1));

const lookOf = (layer: Layer, filtered: boolean, canvas: Canvas) => {
	const blend = layer.blendMode === undefined ? undefined : BLENDS[layer.blendMode];
	const opacity = opacityOf(layer, filtered, canvas);
	return {
		...(layer.name === undefined ? {} : { name: layer.name }),
		...(layer.hidden === true ? { hidden: true } : {}),
		...(opacity < 1 ? { opacity } : {}),
		...(blend === undefined || blend === 'normal' ? {} : { blend }),
		...(layer.protected?.all === true ? { locked: true } : {}),
	};
};

const maskBoxOf = (mask: LayerMaskData): Box => {
	const x = mask.left ?? 0;
	const y = mask.top ?? 0;
	return {
		x,
		y,
		width: Math.max(0, (mask.right ?? 0) - x),
		height: Math.max(0, (mask.bottom ?? 0) - y),
	};
};

/** Where two boxes meet; none where they do not. */
const meetOf = (one: Box, other: Box): Box | undefined => {
	const x = Math.max(one.x, other.x);
	const y = Math.max(one.y, other.y);
	const width = Math.min(one.x + one.width, other.x + other.width) - x;
	const height = Math.min(one.y + one.height, other.y + other.height) - y;
	return width > 0 && height > 0 ? { x, y, width, height } : undefined;
};

/**
 * The mask's rows within `shown`, a part of its `box`, each grey lightened
 * by the mask's density: at 0 it hides nothing, as in Photoshop.
 */
const greyRows =
	(pixels: PixelData, box: Box, shown: Box, density: number): RowOf =>
	(y) => {
		const row = rowsOf(pixels)(shown.y - box.y + y);
		const start = (shown.x - box.x) * 4;
		return Uint8ClampedArray.from(
			row.subarray(start, start + shown.width * 4),
			(value, index) => (index % 4 === 3 ? 255 : 255 - density * (255 - value))
		);
	};

/**
 * The layer's mask as the plan has it, decoded now: its grey picture, cut to
 * `crop`, the layer's own picture, where it masks only that, and the grey
 * past it. Nothing where the mask shows the whole layer.
 */
const maskOf = (layer: Layer, plan: MaskPlan, crop: Box | undefined): ImportedMask | undefined => {
	const data = maskDataOf(layer, plan.source);
	if (data === undefined) return undefined;
	const density = densityOf(layer, plan.source);
	const outside = 1 - density * (1 - (data.defaultColor ?? 0) / 255);
	const box = maskBoxOf(data);
	const shown = crop === undefined ? box : meetOf(box, crop);
	const pixels =
		shown === undefined || shown.width === 0 || shown.height === 0
			? undefined
			: plan.source === 'real'
				? getLayerRealMaskImageData(layer)
				: getLayerMaskImageData(layer);
	const image =
		pixels === undefined ||
		shown === undefined ||
		pixels.width !== box.width ||
		pixels.height !== box.height
			? undefined
			: {
					...shown,
					href: pngUrlOf(
						pngOf(shown.width, shown.height, greyRows(pixels, box, shown, density))
					),
				};
	return image === undefined && outside >= 1 ? undefined : { image, outside };
};

/** A blend that draws a layer as it is: normal, as an adjustment layer's mostly is. */
const plainBlend = (layer: Layer): boolean =>
	layer.blendMode === undefined ||
	layer.blendMode === 'normal' ||
	layer.blendMode === PASS_THROUGH;

/**
 * Whether the layer's masks hide any of it: a vector mask with a shape, or a
 * layer mask with a grey in it darker than white at more than no density.
 * Photoshop gives each adjustment layer a white layer mask, which hides
 * nothing, and is read as none: a mask with no box, its one grey white, or
 * a box of white decoded and seen to be.
 */
const masksHide = (layer: Layer): boolean => {
	if (hasVectorMask(layer)) return true;
	const mask = layer.mask;
	if (!hasUserMask(layer) || mask === undefined || densityOf(layer, 'user') === 0) return false;
	if ((mask.defaultColor ?? 0) < 255) return true;
	const box = maskBoxOf(mask);
	if (box.width === 0 || box.height === 0) return false;
	const pixels = getLayerMaskImageData(layer);
	if (pixels === undefined) return true;
	const rows = rowsOf(pixels);
	return Array.from({ length: pixels.height }, (_, y) => rows(y)).some((row) =>
		row.some((value, index) => index % 4 === 0 && value < 255)
	);
};

/** Whether an adjustment layer is drawn whole: shown, unmasked, at full opacity, in normal blend. */
const plainAdjustment = (layer: Layer, context: Context): boolean =>
	layer.hidden !== true &&
	!context.masked.has(layer) &&
	(layer.opacity ?? 1) * (layer.fillOpacity ?? 1) >= 1 &&
	plainBlend(layer);

/**
 * What an adjustment layer comes through as: the editor's adjustments for
 * it, at its opacity, near where its blend is not normal; or none where it
 * is left out: hidden, as it changes nothing then and a group of it would
 * hide what it holds; masked, as the editor's adjustments apply to a whole
 * layer and a mask of the adjustment's own would hide the layers it adjusts
 * where it should leave them as they are; or of a kind the editor has no
 * adjustment for.
 */
const keptAdjustmentsOf = (layer: Layer, context: Context): MappedAdjustments | undefined => {
	if (layer.adjustment === undefined || layer.hidden === true || context.masked.has(layer))
		return undefined;
	const mapped = mapPsdAdjustment(layer.adjustment);
	if (mapped === undefined) return undefined;
	const faded = fadedBy(mapped, (layer.opacity ?? 1) * (layer.fillOpacity ?? 1));
	return { ...faded, near: faded.near || !plainBlend(layer) };
};

/**
 * The layers, bottom first, as a drawing's are and as `ag-psd` hands them
 * over: a PSD's first layer record is its bottom layer, and `ag-psd` reads
 * the records from the last and puts each before the ones read, so a
 * `children[0]` is the bottom, though Photoshop's panel shows the top first;
 * each adjustment layer applied to the layers under it that it applies to
 * (`adjustedRun`, `adjustedAll`), or left out. One layer's pixels are
 * decoded and encoded after another's, not all of them at once.
 */
const layersOf = (layers: readonly Layer[], context: Context): readonly ImportedLayer[] =>
	layers.reduce<readonly ImportedLayer[]>((below, layer, index) => {
		if (!isAdjustment(layer))
			return [...below, ...layerOf(layer, clipOf(layers, index, context), context)];
		const kept = keptAdjustmentsOf(layer, context);
		if (kept === undefined || kept.list.length === 0) return below;
		const named = layer.name === undefined ? {} : { name: layer.name };
		return clippedToLayer(layers, index)
			? adjustedRun(below, kept.list, named)
			: adjustedAll(below, kept.list, named);
	}, []);

/**
 * A text layer's plan: its text, or `undefined` where it is kept as its
 * pixels, or `'unread'` where it is kept as its pixels because reading its
 * text threw (`psdText.ts`). Kept as its pixels, too, where what the layer has
 * beside its text would not come through on a vector layer as it does on a
 * raster one: a gradient overlay, which is painted into pixels; and a mask
 * with a filter or a clip, since a vector layer's masks are the layer's own
 * `mask` and `clip-path`, over its styles and in the clip's place, where a
 * raster layer's are its picture's. A colour overlay is the text's colour,
 * as it is painted into the pixels.
 */
const textPlanOf = (
	layer: Layer,
	clip: Clip,
	context: Context
): TextBody | 'unread' | undefined => {
	if (layer.text === undefined || isGroup(layer)) return undefined;
	const overlays = overlaysOf(layer, context.canvas);
	const graded =
		paintable(layer) &&
		(layer.effects?.gradientOverlay ?? []).some((style) => style.enabled !== false);
	const plan = planOf(layer, clip);
	const masked = plan.source !== undefined || plan.clipPath !== undefined;
	const filtered = styledOf(layer, context).filter !== undefined;
	if (
		graded ||
		overlays.paints.some((each) => !each.even) ||
		(masked && (filtered || clip === 'clipped'))
	) {
		return undefined;
	}
	const mix = mixAt(overlays.paints, layer.fillOpacity ?? 1, 0, 0);
	const painted = overlays.paints.length > 0 && mix.opacity > 0;
	const paint: TextPaint = {
		recolour: ({ red, green, blue }) =>
			painted
				? {
						red: ((mix.painted[0] ?? 0) + red * mix.kept) / mix.opacity,
						green: ((mix.painted[1] ?? 0) + green * mix.kept) / mix.opacity,
						blue: ((mix.painted[2] ?? 0) + blue * mix.kept) / mix.opacity,
					}
				: { red, green, blue },
		// The overlays' opacity, as they are painted into a layer's pixels where no filter fades them (`opacityOf`).
		opacity: overlays.paints.length > 0 && !filtered ? mix.opacity : undefined,
	};
	return textBodyOf(
		layer.text,
		showsPixels(layer, context.canvas) ? boundsOf(layer) : undefined,
		paint
	);
};

/** The plans of every text layer kept, groups and what they hold, depth first. */
const textPlansIn = (
	layers: readonly Layer[],
	context: Context
): readonly (TextBody | 'unread' | undefined)[] =>
	layers.flatMap((layer, index) =>
		isAdjustment(layer)
			? []
			: [
					...(layer.text === undefined || isGroup(layer)
						? []
						: [textPlanOf(layer, clipOf(layers, index, context), context)]),
					...textPlansIn(layer.children ?? [], context),
				]
	);

/**
 * A layer as the drawing's layers: one, but for a text layer drawn only
 * near what Photoshop draws, which is its text over its pixels, hidden, so
 * the user can show what the file showed. The pixels go under the text, and
 * are clipped where it is, so a run of layers clipped to the text stays
 * clipped to it.
 */
const layerOf = (layer: Layer, clip: Clip, context: Context): readonly ImportedLayer[] => {
	const text = layer.text === undefined ? undefined : textPlanOf(layer, clip, context);
	if (typeof text !== 'object') return [oneLayerOf(layer, clip, context)];
	const mask = maskOf(layer, planOf(layer, clip), undefined);
	const vector: ImportedLayer = {
		kind: 'vector',
		...layerLookOf(layer, clip, context),
		...(mask === undefined ? {} : { mask }),
		body: text.body,
	};
	return text.near ? [{ ...oneLayerOf(layer, clip, context), hidden: true }, vector] : [vector];
};

/** What any layer says of itself, but its mask, which each kind places its own way. */
const layerLookOf = (layer: Layer, clip: Clip, context: Context) => {
	const { filter } = styledOf(layer, context);
	const plan = planOf(layer, clip);
	return {
		...lookOf(layer, filter !== undefined, context.canvas),
		...(clip === 'clipped' ? { clipped: true } : {}),
		...(plan.clipPath === undefined ? {} : { clipPath: plan.clipPath }),
		...(filter === undefined ? {} : { filter }),
	};
};

const oneLayerOf = (layer: Layer, clip: Clip, context: Context): ImportedLayer => {
	const { filter } = styledOf(layer, context);
	const plan = planOf(layer, clip);
	const look = layerLookOf(layer, clip, context);
	if (isGroup(layer)) {
		const mask = maskOf(layer, plan, undefined);
		return {
			kind: 'group',
			...look,
			...(mask === undefined ? {} : { mask }),
			children: layersOf(layer.children ?? [], context),
		};
	}
	const image = imageOf(layer, context.canvas, filter === undefined);
	const mask = image === undefined ? undefined : maskOf(layer, plan, image);
	return { kind: 'raster', ...look, ...(mask === undefined ? {} : { mask }), image };
};

/**
 * A file whose layers show nothing of their own: one with none, as Photoshop
 * writes a flattened file, or one empty layer with no name, as `ag-psd` and
 * other tools that must write a layer write one, or only adjustment layers
 * and empty ones. Its composite picture is what it looks like.
 */
const isFlat = (layers: readonly Layer[], canvas: Canvas): boolean =>
	everyLayer(layers).every(
		(layer) => isGroup(layer) || isAdjustment(layer) || !showsPixels(layer, canvas)
	);

/** A flattened file's composite picture, as one layer named after the file. */
const compositeOf = (psd: Psd, stem: string | undefined): readonly ImportedLayer[] => {
	const pixels = getCompositeImageData(psd);
	if (pixels === undefined) return [];
	const image = { x: 0, y: 0, width: psd.width, height: psd.height, href: hrefOf(pixels) };
	return [{ kind: 'raster', ...(stem === undefined ? {} : { name: stem }), image }];
};

/** The colour modes `ag-psd` reads, by the header's number, and the depths it reads each at. */
const DEPTHS: Readonly<Record<number, readonly number[]>> = {
	// Bitmap, greyscale, indexed, RGB, CMYK.
	0: [1],
	1: [8, 16, 32],
	2: [8],
	3: [8, 16, 32],
	4: [8, 16],
};

const CMYK = 4;

type Header = Readonly<{
	version: number;
	width: number;
	height: number;
	depth: number;
	mode: number;
}>;

/** The file's header, read here so that what it is is known before `ag-psd` reads a byte past it. */
const headerOf = (bytes: Uint8Array): Header => {
	if (bytes.length < 26) throw new ImportRefused('unreadable');
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	return {
		version: view.getUint16(4),
		height: view.getUint32(14),
		width: view.getUint32(18),
		depth: view.getUint16(22),
		mode: view.getUint16(24),
	};
};

/** A header the app reads, or the reason it does not. */
const checked = (header: Header): Header => {
	const depths = DEPTHS[header.mode];
	if (
		(header.version !== 1 && header.version !== 2) ||
		depths === undefined ||
		!depths.includes(header.depth)
	) {
		throw new ImportRefused('unsupported-version');
	}
	// No drawing is narrower or shorter than a pixel, and Photoshop writes none.
	if (header.width === 0 || header.height === 0) throw new ImportRefused('unreadable');
	if (header.width * header.height > MOST_PIXELS) throw new ImportRefused('too-large');
	return header;
};

/**
 * The bytes `pixels` pixels take as `ag-psd` decodes them: four channels at
 * the file's depth, and a CMYK file's five beside them while it converts,
 * then a row of 8-bit ones at a time for the PNG, which is nothing beside it.
 */
const decodedBytes = (pixels: number, header: Header): number =>
	pixels * (header.mode === CMYK ? 9 : 4) * Math.max(1, header.depth / 8);

/**
 * Refused as too large where a layer, or all of them and the canvas
 * together, would take more than is held decoding them: from the file's own
 * figures, before any is decoded.
 */
const withinBudget = (layers: readonly Layer[], header: Header): void => {
	const canvas = { width: header.width, height: header.height };
	const shown = everyLayer(layers).filter(
		(layer) => !isGroup(layer) && !isAdjustment(layer) && showsPixels(layer, canvas)
	);
	// An adjustment layer's mask is decoded too, to see whether it hides anything.
	const masks = everyLayer(layers)
		.flatMap((layer) => [layer.mask, layer.realMask])
		.filter((mask): mask is LayerMaskData => mask !== undefined && mask.disabled !== true)
		.map(maskBoxOf)
		.map((box) => box.width * box.height);
	const sizes = [
		...shown.map((layer) => boundsOf(layer).width * boundsOf(layer).height),
		...masks,
	];
	const total = [header.width * header.height, ...sizes].reduce(
		(sum, pixels) => sum + decodedBytes(pixels, header),
		0
	);
	if (sizes.some((pixels) => pixels > MOST_PIXELS) || total > MOST_DECODED_BYTES) {
		throw new ImportRefused('too-large');
	}
};

/**
 * What `ag-psd` says when the file is one, but of a kind it cannot read,
 * past what the header says (`checked`): its words, at the version pinned.
 */
const UNSUPPORTED = [
	'Invalid PSD file version',
	'Color mode not supported',
	'bitsPerChannel not supported',
	'Invalid bitsPerChannel',
	'Invalid bitDepth',
];

const refusedFor = (error: unknown): ImportRefused => {
	if (error instanceof ImportRefused) return error;
	const message = error instanceof Error ? error.message : '';
	if (message === 'Exceeded memory limit' || message.startsWith('Invalid size:')) {
		return new ImportRefused('too-large');
	}
	return new ImportRefused(
		UNSUPPORTED.some((start) => message.startsWith(start))
			? 'unsupported-version'
			: 'unreadable'
	);
};

/**
 * The most `ag-psd` may decode reading the file's structure: what it holds
 * beside the layers' pixels, which are left encoded, its descriptors, text
 * and the patterns it decodes as it reads them. None of those is used here,
 * so the limit is small; a pattern past it is skipped, and a structure past
 * it is refused as too large, rather than gigabytes decoded before the budget
 * (`withinBudget`) is even reached.
 */
const MOST_STRUCTURE_BYTES = 64 * 1024 * 1024;

/** The file's structure, with each layer's pixels left encoded until it is converted. */
const structureOf = (bytes: Uint8Array): Psd =>
	readPsd(bytes, {
		useRawData: true,
		skipThumbnail: true,
		skipLinkedFilesData: true,
		// Only the global light, which a style's angle may follow.
		imageResourcesWhitelist: ['globalAngle'],
		totalMemoryLimit: MOST_STRUCTURE_BYTES,
	});

/** A Photoshop file as a drawing, or the `ImportRefused` it is refused with. Synchronous: run it in a worker. */
export const readPsdDrawing = (bytes: Uint8Array, stem: string | undefined): ImportedDrawing => {
	try {
		const header = checked(headerOf(bytes));
		const psd = structureOf(bytes);
		const canvas = { width: psd.width, height: psd.height };
		const angle = psd.imageResources?.globalAngle;
		const children = psd.children ?? [];
		withinBudget(children, header);
		const context = {
			canvas,
			angle: angle === undefined || !Number.isFinite(angle) ? DEFAULT_ANGLE : angle,
			masked: new Set(
				everyLayer(children).filter((each) => isAdjustment(each) && masksHide(each))
			),
		};
		const flat = isFlat(children, canvas);
		const layers = flat ? compositeOf(psd, stem) : layersOf(children, context);
		// A flattened file's composite is what it looks like, adjustments and all.
		const lost = flat ? [] : lostOf(children, context);
		return { size: canvas, layers, ...(lost.length === 0 ? {} : { lost }) };
	} catch (error) {
		throw refusedFor(error);
	}
};

/** What the page posts to the worker: the file's bytes, transferred, and its name without its extension. */
export type PsdRequest = Readonly<{ bytes: ArrayBuffer; stem: string | undefined }>;

/** What the worker posts back: the drawing, or why the file was refused. */
export type PsdReply =
	Readonly<{ drawing: ImportedDrawing }> | Readonly<{ refusal: ImportRefusal }>;

/** The reply to a request; never throws. */
export const answerPsd = (request: PsdRequest): PsdReply => {
	try {
		return { drawing: readPsdDrawing(new Uint8Array(request.bytes), request.stem) };
	} catch (error) {
		return { refusal: refusalOf(error) };
	}
};
