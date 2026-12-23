/** A layer is vector, raster, or a group of layers. */
export const LAYER_KINDS = ['vector', 'raster', 'group'] as const;

export type LayerKind = (typeof LAYER_KINDS)[number];

/**
 * Local names of the app's attributes on a layer, in `DRAWING_NAMESPACE`:
 * `kind`, `vector`, `raster` or `group`, inferred where absent; `name`, the
 * name the user typed, an unnamed layer going by its number; and `locked`,
 * `"true"` on a layer the tools may not change.
 */
export const LAYER_ATTRIBUTES = {
	kind: 'kind',
	name: 'name',
	locked: 'locked',
} as const;

/**
 * `mix-blend-mode`'s values: the sixteen every editor offers, and
 * `plus-lighter`, the colours added, which is Photoshop's Linear Dodge (Add)
 * and Procreate's Add, in the order Photoshop lists them. Every browser the
 * app runs in draws `plus-lighter`: Chrome 100, Firefox 99 and Safari 9.1.
 * https://developer.mozilla.org/en-US/docs/Web/CSS/mix-blend-mode
 * https://drafts.fxtf.org/compositing/#porterduffcompositingoperators_plus_lighter
 */
export const BLEND_MODES = [
	'normal',
	'darken',
	'multiply',
	'color-burn',
	'lighten',
	'screen',
	'color-dodge',
	'plus-lighter',
	'overlay',
	'soft-light',
	'hard-light',
	'difference',
	'exclusion',
	'hue',
	'saturation',
	'color',
	'luminosity',
] as const;

export type BlendMode = (typeof BLEND_MODES)[number];

export const isBlendMode = (value: string): value is BlendMode =>
	(BLEND_MODES as readonly string[]).includes(value);

/**
 * A raster layer's longer side in pixels, at most: one pixel per user unit
 * until here, fewer past it, so a large canvas is not a bitmap no phone holds.
 */
export const RASTER_MAX_SIDE = 4096;

const LAYER_ID = /^layer-([1-9]\d*)$/;

/** The id the app gives the n-th layer it makes: `layer-1`. */
export const layerId = (n: number): string => {
	if (!Number.isInteger(n) || n < 1)
		throw new RangeError(`a layer's number counts from 1, not ${n}`);
	return `layer-${n}`;
};

/** The number in an id this app gave, or `undefined` for any other id. */
export const layerNumber = (id: string): number | undefined => {
	const match = LAYER_ID.exec(id);
	return match?.[1] === undefined ? undefined : Number(match[1]);
};

/**
 * The SVG elements that draw, and so make a layer when they sit at the root.
 * `<defs>`, `<title>`, `<desc>`, `<metadata>`, `<style>` and the elements that
 * only define things are not among them.
 * https://svgwg.org/svg2-draft/struct.html#TermGraphicsElement
 */
export const GRAPHICS_ELEMENTS = [
	'g',
	'path',
	'rect',
	'circle',
	'ellipse',
	'line',
	'polyline',
	'polygon',
	'text',
	'image',
	'use',
	'svg',
	'switch',
] as const;

export const isGraphicsElement = (localName: string): boolean =>
	(GRAPHICS_ELEMENTS as readonly string[]).includes(localName);
