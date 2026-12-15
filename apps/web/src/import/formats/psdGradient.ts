import type { Color, EffectSolidGradient, LayerEffectGradientOverlay } from 'ag-psd';

/**
 * A Photoshop layer's gradient overlay as the colour and opacity it paints
 * at each pixel of the canvas (§7, "Import"), for `psdRead.ts` to paint into
 * the layer's pixels as it paints a colour overlay, rather than as an SVG
 * gradient: a gradient's stops mixed in Photoshop's perceptual space, its
 * midpoints and its reflected and diamond styles are each more than an SVG
 * `<linearGradient>` or `<radialGradient>` can say, and one drawn through
 * the layer's alpha in its filter would be an `feImage` of an element,
 * which Firefox does not draw.
 *
 * The geometry is the one psd-tools draws a gradient with
 * (`psd_tools/composite/paint.py`, `draw_gradient_fill`, and its vertical
 * case, `_vertical_overlay_geometry`): the gradient centred on the layer's
 * box, aligned with the layer, or the canvas's, not, moved by the style's
 * offset as a share of that box, and as long as the box is wide at 0° and
 * 180° and tall at 90° and 270°, between the two at an angle between, times
 * the style's scale; linear from one end to the other, radial from the
 * centre out to half that length, reflected from the centre out both ways and
 * diamond the same, its corners toward the angle and across it. The stops are
 * mixed in sRGB for a gradient that names no way to mix them, as Photoshop's
 * own did before it named one, and for `classic`, in linear light for
 * `linear`, and in Oklab for `perceptual`, which Photoshop does not document
 * and is this app's own reading of it; each stop's midpoint is where the mix
 * between it and the stop before it is half and half, the mix even on each
 * side of it, as GIMP's linear segments are, and a colour's mix is bent
 * toward smoothstep by half the gradient's smoothness. psd-tools mixes every
 * stop evenly and reads neither the way of mixing, the midpoints nor the
 * smoothness, so those are this app's own choices.
 *
 * Not painted, and said: an angle gradient, whose way round psd-tools and
 * Adobe's own words disagree on; a noise gradient; a gradient overlay in a
 * blend other than normal, which blends with what is under the layer; and a
 * stop of a colour not given as red, green and blue. Drawn near and said:
 * `smooth`, mixed as `classic` is.
 */

/** A colour, 0 to 255 a channel, and how opaque it is laid on, 0 to 1. */
type Tint = Readonly<{ red: number; green: number; blue: number; opacity: number }>;

/** What an overlay paints: at a pixel of the canvas, by its top left corner, and the most opaque it is anywhere. */
export type Paint = Readonly<{
	tintAt: (x: number, y: number) => Tint;
	/** The most opaque it is laid on anywhere, 0 to 1. */
	opacity: number;
	/** Whether it is laid on as opaque everywhere. */
	even: boolean;
}>;

export type Box = Readonly<{ x: number; y: number; width: number; height: number }>;

/** A gradient overlay painted, and whether it is not quite as Photoshop draws it; none where it is not painted. */
export type GradientPainted = Readonly<{ paint: Paint; near: boolean }> | undefined;

/** Photoshop's default for a gradient overlay's angle, upward. */
const DEFAULT_ANGLE = 90;

/** How many steps of the gradient are worked out once, each pixel taking the nearest. */
const STEPS = 4096;

const clamp = (value: number, least: number, most: number): number =>
	Number.isFinite(value) ? Math.min(most, Math.max(least, value)) : least;

type Rgb = readonly [number, number, number];

/** A colour as red, green and blue from 0 to 1; none for another model. */
const rgbOf = (color: Color): Rgb | undefined => {
	if ('r' in color) return [color.r / 255, color.g / 255, color.b / 255];
	if ('fr' in color) return [color.fr, color.fg, color.fb];
	return undefined;
};

const toLinear = (value: number): number =>
	value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;

const fromLinear = (value: number): number => {
	const kept = clamp(value, 0, 1);
	return kept <= 0.0031308 ? 12.92 * kept : 1.055 * kept ** (1 / 2.4) - 0.055;
};

type Matrix = readonly [Rgb, Rgb, Rgb];

const times = (matrix: Matrix, [a, b, c]: Rgb): Rgb =>
	[0, 1, 2].map((row) => {
		const [x, y, z] = matrix[row] ?? [0, 0, 0];
		return x * a + y * b + z * c;
	}) as unknown as Rgb;

/** Björn Ottosson's Oklab, https://bottosson.github.io/posts/oklab/ */
const TO_LMS: Matrix = [
	[0.4122214708, 0.5363325363, 0.0514459929],
	[0.2119034982, 0.6806995451, 0.1073969566],
	[0.0883024619, 0.2817188376, 0.6299787005],
];
const TO_LAB: Matrix = [
	[0.2104542553, 0.793617785, -0.0040720468],
	[1.9779984951, -2.428592205, 0.4505937099],
	[0.0259040371, 0.7827717662, -0.808675766],
];
const FROM_LAB: Matrix = [
	[1, 0.3963377774, 0.2158037573],
	[1, -0.1055613458, -0.0638541728],
	[1, -0.0894841775, -1.291485548],
];
const FROM_LMS: Matrix = [
	[4.0767416621, -3.3077115913, 0.2309699292],
	[-1.2684380046, 2.6097574011, -0.3413193965],
	[-0.0041960863, -0.7034186147, 1.707614701],
];

type Space = Readonly<{ into: (rgb: Rgb) => Rgb; outOf: (mixed: Rgb) => Rgb }>;

const each = (rgb: Rgb, change: (value: number) => number): Rgb =>
	rgb.map(change) as unknown as Rgb;

const SPACES = {
	srgb: { into: (rgb: Rgb) => rgb, outOf: (mixed: Rgb) => each(mixed, (v) => clamp(v, 0, 1)) },
	linear: {
		into: (rgb: Rgb) => each(rgb, toLinear),
		outOf: (mixed: Rgb) => each(mixed, fromLinear),
	},
	oklab: {
		into: (rgb: Rgb) => times(TO_LAB, each(times(TO_LMS, each(rgb, toLinear)), Math.cbrt)),
		outOf: (mixed: Rgb) =>
			each(
				times(
					FROM_LMS,
					each(times(FROM_LAB, mixed), (v) => v ** 3)
				),
				fromLinear
			),
	},
} as const satisfies Record<string, Space>;

type Stop<T> = Readonly<{ location: number; midpoint: number; value: T }>;

/** Where between two stops `t` is, 0 to 1, the midpoint of the later where the mix is half and half. */
const between = (from: number, to: number, midpoint: number, t: number): number => {
	const span = to - from;
	const u = span > 0 ? clamp((t - from) / span, 0, 1) : 1;
	const middle = clamp(midpoint, 0.001, 0.999);
	return u <= middle ? (0.5 * u) / middle : 0.5 + (0.5 * (u - middle)) / (1 - middle);
};

/** The two stops `t` is between, by location, and how far from the first: the ends past the first and the last. */
const mixOf = <T>(
	stops: readonly Stop<T>[],
	t: number
): Readonly<{ from: T; to: T; u: number }> => {
	const first = stops[0];
	const last = stops[stops.length - 1];
	if (first === undefined || last === undefined) throw new RangeError('a gradient has stops');
	if (t <= first.location) return { from: first.value, to: first.value, u: 0 };
	if (t >= last.location) return { from: last.value, to: last.value, u: 0 };
	const after = stops.findIndex((stop) => stop.location > t);
	const from = stops[after - 1] ?? first;
	const to = stops[after] ?? last;
	return {
		from: from.value,
		to: to.value,
		u: between(from.location, to.location, to.midpoint, t),
	};
};

/** Stops in order of location, as Photoshop draws them. */
const sorted = <T>(stops: readonly Stop<T>[]): readonly Stop<T>[] =>
	[...stops].sort((one, other) => one.location - other.location);

const methodOf = (style: LayerEffectGradientOverlay) => {
	const method = style.interpolationMethod;
	return {
		space:
			method === 'linear'
				? SPACES.linear
				: method === 'perceptual'
					? SPACES.oklab
					: SPACES.srgb,
		// A gradient that names no way to mix is one from before Photoshop named any, which bent none.
		bends: method !== undefined,
		near: method === 'smooth',
	};
};

/** Each step of the gradient, `0` its start and `STEPS - 1` its end, as a tint at the style's opacity. */
const tableOf = (
	style: LayerEffectGradientOverlay,
	gradient: EffectSolidGradient,
	colors: readonly Stop<Rgb>[],
	opacities: readonly Stop<number>[]
): readonly Tint[] => {
	const { space, bends } = methodOf(style);
	const bend = bends ? clamp(gradient.smoothness ?? 1, 0, 1) / 2 : 0;
	const mixed = colors.map((stop) => ({ ...stop, value: space.into(stop.value) }));
	const opacity = clamp(style.opacity ?? 1, 0, 1);
	return Array.from({ length: STEPS }, (_, index) => {
		const t = index / (STEPS - 1);
		const color = mixOf(mixed, t);
		const u = (1 - bend) * color.u + bend * color.u * color.u * (3 - 2 * color.u);
		const [red, green, blue] = space.outOf(
			color.from.map(
				(value, channel) => value + u * ((color.to[channel] ?? value) - value)
			) as unknown as Rgb
		);
		const alpha = mixOf(opacities, t);
		return {
			red: Math.round(red * 255),
			green: Math.round(green * 255),
			blue: Math.round(blue * 255),
			opacity: opacity * clamp(alpha.from + alpha.u * (alpha.to - alpha.from), 0, 1),
		};
	});
};

/** Where along the gradient a point is, 0 to 1, from where it is from the centre over the gradient's length. */
type Place = (x: number, y: number) => number;

const placeOf = (style: LayerEffectGradientOverlay, angle: number): Place | undefined => {
	const theta = (angle * Math.PI) / 180;
	const along = (x: number, y: number) => Math.cos(theta) * x - Math.sin(theta) * y;
	const across = (x: number, y: number) => Math.sin(theta) * x + Math.cos(theta) * y;
	switch (style.type ?? 'linear') {
		case 'linear':
			return (x, y) => 0.5 * (along(x, y) + 1);
		case 'radial':
			return (x, y) => Math.hypot(x, y);
		case 'reflected':
			return (x, y) => Math.abs(along(x, y));
		case 'diamond':
			return (x, y) => Math.abs(along(x, y)) + Math.abs(across(x, y));
		default:
			return undefined;
	}
};

/**
 * The gradient overlay as it is painted, where the app paints it, with
 * whether it is not quite as Photoshop draws it: over `layer`, the layer's
 * box on the canvas, or over `canvas` where it is not aligned with the layer.
 */
export const gradientPaintOf = (
	style: LayerEffectGradientOverlay,
	layer: Box,
	canvas: Box
): GradientPainted => {
	const gradient = style.gradient;
	if (gradient?.type !== 'solid' || (style.blendMode ?? 'normal') !== 'normal') return undefined;
	const rgbs = gradient.colorStops.map((stop) => rgbOf(stop.color));
	if (rgbs.length === 0 || rgbs.some((rgb) => rgb === undefined)) return undefined;
	const angle = Number.isFinite(style.angle) ? (style.angle ?? DEFAULT_ANGLE) : DEFAULT_ANGLE;
	const place = placeOf(style, angle);
	if (place === undefined) return undefined;
	const colors = sorted(
		gradient.colorStops.map((stop, index) => ({
			location: clamp(stop.location, 0, 1),
			midpoint: stop.midpoint,
			value: rgbs[index] ?? ([0, 0, 0] as const),
		}))
	);
	const given = sorted(
		gradient.opacityStops.map((stop) => ({
			location: clamp(stop.location, 0, 1),
			midpoint: stop.midpoint,
			value: clamp(stop.opacity, 0, 1),
		}))
	);
	const opacities = given.length === 0 ? [{ location: 0, midpoint: 0.5, value: 1 }] : given;
	const table = tableOf(style, gradient, colors, opacities);
	const box = style.align === false ? canvas : layer;
	const width = Math.max(1, box.width);
	const height = Math.max(1, box.height);
	// How far the angle has turned from across the box toward up it: 0 at 0° and 180°, 1 at 90° and 270°.
	const turned = (((angle % 180) + 180) % 180) / 90;
	const ratio = turned <= 1 ? turned : 2 - turned;
	const length = clamp(style.scale ?? 1, 0.01, 10) * ((1 - ratio) * width + ratio * height);
	const centre = {
		x: box.x + width / 2 + (style.offset?.x ?? 0) * width,
		y: box.y + height / 2 + (style.offset?.y ?? 0) * height,
	};
	const reverse = style.reverse === true;
	const tintAt = (x: number, y: number): Tint => {
		const t = clamp(
			place((2 * (x + 0.5 - centre.x)) / length, (2 * (y + 0.5 - centre.y)) / length),
			0,
			1
		);
		const step = Math.round((reverse ? 1 - t : t) * (STEPS - 1));
		return table[step] ?? { red: 0, green: 0, blue: 0, opacity: 0 };
	};
	const most = Math.max(...opacities.map((stop) => stop.value));
	const least = Math.min(...opacities.map((stop) => stop.value));
	return {
		paint: { tintAt, opacity: clamp(style.opacity ?? 1, 0, 1) * most, even: most === least },
		near: methodOf(style).near,
	};
};
