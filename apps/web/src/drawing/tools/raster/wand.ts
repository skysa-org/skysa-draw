import { cell } from '@skysa/storage';

import { t } from '../../../i18n/t.js';
import { invert } from '../../geometry.js';
import { areaModeOf } from '../../keys.js';
import type { PointerSample, ToolBehavior, ToolContext } from '../types.js';
import { affineOf } from './area.js';
import { guardedLayer } from './guard.js';
import { colorDistance, floodFrom, type Rgba } from './pixels.js';
import { selectArea } from './region.js';
import { surfaceFor } from './surface.js';
import { outlinePath, type PixelMask, traceMask } from './trace.js';

/**
 * Past this many corners an outline is refused rather than made: a path of
 * some twelve megabytes, which every stroke inside the area reads again, and
 * the ants draw. A click on a photograph of two thousand pixels a side makes
 * a few hundred thousand; what reaches this is a picture of specks with
 * `contiguous` off, where the outline is more corners than the picture has
 * pixels.
 */
export const WAND_MAX_CORNERS = 1_000_000;

/** The pixels as the canvas gives them: RGBA, row by row. */
export type Pixels = Readonly<{ data: Uint8ClampedArray; width: number; height: number }>;

const colorAt = (data: Uint8ClampedArray, index: number): Rgba => [
	data[index * 4] ?? 0,
	data[index * 4 + 1] ?? 0,
	data[index * 4 + 2] ?? 0,
	data[index * 4 + 3] ?? 0,
];

/**
 * The pixels the wand selects from `(x, y)`, in the layer's pixels: those
 * whose color is within `tolerance` (0 to 1, `colorDistance`) of the one
 * there, joined to it by their sides where `contiguous`, else wherever they
 * are. Never empty, since the pixel clicked is always selected; none for a
 * point outside the pixels.
 */
export const wandMask = (
	pixels: Pixels,
	x: number,
	y: number,
	tolerance: number,
	contiguous: boolean
): PixelMask | undefined => {
	const { data, width, height } = pixels;
	const px = Math.floor(x);
	const py = Math.floor(y);
	if (!(px >= 0 && py >= 0 && px < width && py < height)) return undefined;
	const seed = py * width + px;
	const target = colorAt(data, seed);
	const reach = Math.max(0, tolerance);
	const near = (index: number): boolean => colorDistance(colorAt(data, index), target) <= reach;
	const selected = contiguous
		? floodFrom(width, height, seed, near)
		: new Uint8Array(width * height).map((_, index) => (near(index) ? 1 : 0));
	return { selected, width, height };
};

const nothing = (): undefined => undefined;

/**
 * A tool that acts on a click, where the pointer was pressed, once it lifts:
 * so a press a second finger turns into a pinch, or Escape cancels, selects
 * nothing. The keys are read as the press began, as the marquee reads them.
 */
export const onRelease = (
	act: (context: ToolContext, sample: PointerSample) => void
): ToolBehavior => {
	const pressed = cell<PointerSample | undefined>(undefined);
	return {
		begin: (_context, sample) => {
			pressed.current = sample;
		},
		move: nothing,
		end: (context) => {
			const sample = pressed.current;
			pressed.current = undefined;
			if (sample !== undefined) act(context, sample);
		},
		cancel: () => {
			pressed.current = undefined;
		},
	};
};

const selectFrom = (context: ToolContext, sample: PointerSample): void => {
	if (guardedLayer(context, 'read') === undefined) return;
	const surface = surfaceFor(context);
	if (surface === undefined) return;
	const { tolerance, contiguous } = context.options;
	const mode = areaModeOf(sample, context.options.areaMode);
	surface.ready
		.then(() => {
			const ctx = surface.canvas.getContext('2d');
			if (ctx === null) return;
			if (!surface.readable()) {
				context.notify(t('tools.wandUnreadable'));
				return;
			}
			const { width, height } = surface.canvas;
			const [x, y] = surface.toPixel(sample.x, sample.y);
			const mask = wandMask(
				ctx.getImageData(0, 0, width, height),
				x,
				y,
				tolerance,
				contiguous
			);
			if (mask === undefined) {
				selectArea(context, undefined, mode);
				return;
			}
			const outline = traceMask(mask);
			if (outline.corners.length > WAND_MAX_CORNERS) {
				context.notify(t('tools.wandTooDetailed'));
				return;
			}
			const path = outlinePath(outline, invert(affineOf(surface.toPixel)));
			selectArea(context, path, mode);
		})
		.catch(() => context.notify(t('tools.wandUnreadable')));
};

export const wandBehavior = (): ToolBehavior => onRelease(selectFrom);
